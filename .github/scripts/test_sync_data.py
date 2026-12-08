"""sync_data.py 单元测试。"""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(__file__))
import sync_data  # noqa: E402


def make_bookmark(idx, **extra):
    bm = {
        'id': f'bm-{idx}',
        'url': f'https://example.com/{idx}',
        'title': f'Title {idx}',
        'description': f'Desc {idx}',
        'categoryId': 'cat-1',
        'tags': ['dev'],
        'favicon': f'https://example.com/{idx}/favicon.ico',
        'createdAt': 1700000000000 + idx,
        'updatedAt': 1700000001000 + idx,
    }
    bm.update(extra)
    return bm


class TestSyncData(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.data_dir = os.path.join(self.tmp.name, 'data')
        self.src_dir = os.path.join(self.tmp.name, 'src')
        os.makedirs(self.data_dir, exist_ok=True)
        os.makedirs(self.src_dir, exist_ok=True)

    def tearDown(self):
        self.tmp.cleanup()

    def write_src(self, meta, cats, bom=False):
        enc = 'utf-8-sig' if bom else 'utf-8'
        with open(os.path.join(self.src_dir, 'meta.json'), 'w', encoding=enc) as f:
            json.dump(meta, f, ensure_ascii=False)
        with open(os.path.join(self.src_dir, 'categories.json'), 'w', encoding=enc) as f:
            json.dump(cats, f, ensure_ascii=False)

    def read_out(self):
        with open(os.path.join(self.data_dir, 'bookmarks.json'), encoding='utf-8') as f:
            return json.load(f)

    def test_filters_deleted_and_strips_internal_fields(self):
        bms = [
            make_bookmark(1, isDeleted=False, hasSnapshot=True, contentHash='abc'),
            make_bookmark(2, isDeleted=True, hasSnapshot=False, contentHash='def'),
            None,
            'garbage',
        ]
        cats = [
            {'id': 'cat-1', 'name': '开发'},
            {'id': 'cat-2', 'name': '已删', 'isDeleted': True},
        ]
        self.write_src({'bookmarks': bms}, cats)

        written = sync_data.sync(data_dir=self.data_dir, source_dir=self.src_dir, force=False)
        self.assertTrue(written)

        out = self.read_out()
        self.assertEqual(len(out['bookmarks']), 1)
        self.assertEqual(out['bookmarks'][0]['id'], 'bm-1')
        self.assertNotIn('isDeleted', out['bookmarks'][0])
        self.assertNotIn('hasSnapshot', out['bookmarks'][0])
        self.assertNotIn('contentHash', out['bookmarks'][0])
        self.assertEqual([c['id'] for c in out['categories']], ['cat-1'])
        self.assertTrue(out['updatedAt'])

    def test_bom_utf8_sources_supported(self):
        self.write_src({'bookmarks': [make_bookmark(1)]}, [{'id': 'cat-1', 'name': '工具'}], bom=True)
        self.assertTrue(sync_data.sync(data_dir=self.data_dir, source_dir=self.src_dir, force=False))
        self.assertEqual(len(self.read_out()['bookmarks']), 1)

    def test_idempotent_noop_when_unchanged(self):
        self.write_src({'bookmarks': [make_bookmark(1)]}, [{'id': 'cat-1', 'name': '工具'}])
        self.assertTrue(sync_data.sync(data_dir=self.data_dir, source_dir=self.src_dir, force=False))
        first_ts = self.read_out()['updatedAt']

        # 第二次新增被删除记录或内部字段变化，清洗后等价，不应重写文件
        self.write_src(
            {'bookmarks': [make_bookmark(1, contentHash='changed'), make_bookmark(2, isDeleted=True)]},
            [{'id': 'cat-1', 'name': '工具'}],
        )
        self.assertFalse(sync_data.sync(data_dir=self.data_dir, source_dir=self.src_dir, force=False))
        self.assertEqual(self.read_out()['updatedAt'], first_ts)

    def test_shrink_guard_blocks_and_force_overrides(self):
        cats = [{'id': 'cat-1', 'name': '工具'}]
        self.write_src({'bookmarks': [make_bookmark(i) for i in range(30)]}, cats)
        self.assertTrue(sync_data.sync(data_dir=self.data_dir, source_dir=self.src_dir, force=False))

        # 30 -> 10（降幅 > 30%）默认中止
        self.write_src({'bookmarks': [make_bookmark(i) for i in range(10)]}, cats)
        with self.assertRaises(SystemExit):
            sync_data.sync(data_dir=self.data_dir, source_dir=self.src_dir, force=False)
        self.assertEqual(len(self.read_out()['bookmarks']), 30)

        # force=True 允许写入
        self.assertTrue(sync_data.sync(data_dir=self.data_dir, source_dir=self.src_dir, force=True))
        self.assertEqual(len(self.read_out()['bookmarks']), 10)

    def test_category_wipe_guard(self):
        bms = [make_bookmark(1)]
        self.write_src({'bookmarks': bms}, [{'id': 'cat-1', 'name': '工具'}])
        sync_data.sync(data_dir=self.data_dir, source_dir=self.src_dir, force=False)

        self.write_src({'bookmarks': bms}, [])
        with self.assertRaises(SystemExit):
            sync_data.sync(data_dir=self.data_dir, source_dir=self.src_dir, force=False)

        self.assertTrue(sync_data.sync(data_dir=self.data_dir, source_dir=self.src_dir, force=True))
        self.assertEqual(self.read_out()['categories'], [])

    def test_rejects_empty_active_bookmarks(self):
        self.write_src({'bookmarks': [make_bookmark(1, isDeleted=True), None]}, [])
        with self.assertRaises(SystemExit):
            sync_data.sync(data_dir=self.data_dir, source_dir=self.src_dir, force=True)

    def test_rejects_corrupted_previous_file(self):
        with open(os.path.join(self.data_dir, 'bookmarks.json'), 'w', encoding='utf-8') as f:
            f.write('[]')
        self.write_src({'bookmarks': [make_bookmark(1)]}, [])
        with self.assertRaises(SystemExit):
            sync_data.sync(data_dir=self.data_dir, source_dir=self.src_dir, force=False)


if __name__ == '__main__':
    unittest.main()
