"""合并并清洗 WebDAV 书签，写入免密码页面使用的 data/bookmarks.json。"""
import json
import os
from datetime import datetime, timezone

# 旧版至少有 MIN_BASE 条有效书签时，新数据少于旧数据的 SHRINK_RATIO 即中止；新数据为 0 条一律中止
SHRINK_RATIO = 0.7
MIN_BASE = 20

# 前端实际使用的书签字段白名单，自动剥离 isDeleted / hasSnapshot / contentHash 等内部同步字段
BOOKMARK_FIELDS = (
    'id',
    'url',
    'title',
    'description',
    'categoryId',
    'tags',
    'favicon',
    'createdAt',
    'updatedAt',
)


def load_source(source_dir, name):
    path = os.path.join(source_dir, name)
    if not os.path.exists(path) or os.path.getsize(path) == 0:
        raise SystemExit(f'ERROR: {path} missing or empty')
    try:
        with open(path, encoding='utf-8-sig') as f:
            head = f.read(200).strip()
            if not head.startswith('{') and not head.startswith('['):
                raise SystemExit(f'ERROR: {path} does not look like JSON')
            f.seek(0)
            return json.load(f)
    except json.JSONDecodeError as e:
        raise SystemExit(f'ERROR: {path} invalid JSON: {e}') from e


def load_previous(out_path):
    if not os.path.exists(out_path):
        return None
    try:
        with open(out_path, encoding='utf-8-sig') as f:
            data = json.load(f)
    except json.JSONDecodeError as e:
        raise SystemExit(f'ERROR: invalid previous bookmarks JSON: {e}') from e
    if (
        not isinstance(data, dict)
        or not isinstance(data.get('bookmarks'), list)
        or not isinstance(data.get('categories'), list)
    ):
        raise SystemExit('ERROR: invalid previous bookmarks data')
    return data


def active_count(bookmarks):
    return sum(1 for b in bookmarks if isinstance(b, dict) and not b.get('isDeleted'))


def clean_bookmarks(raw_bookmarks):
    cleaned = []
    for b in raw_bookmarks:
        if not isinstance(b, dict) or b.get('isDeleted'):
            continue
        cleaned.append({k: b[k] for k in BOOKMARK_FIELDS if k in b})
    return cleaned


def clean_categories(raw_categories):
    return [c for c in raw_categories if isinstance(c, dict) and not c.get('isDeleted')]


def canon(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def sync(data_dir=None, source_dir=None, force=None):
    data_dir = data_dir or os.environ.get('DATA_DIR', 'data')
    source_dir = source_dir or os.environ.get('SOURCE_DIR', data_dir)
    out_path = os.path.join(data_dir, 'bookmarks.json')
    if force is None:
        force = os.environ.get('FORCE', '').lower() == 'true'

    meta = load_source(source_dir, 'meta.json')
    raw_cats = load_source(source_dir, 'categories.json')
    raw_bookmarks = meta.get('bookmarks', []) if isinstance(meta, dict) else meta
    if not isinstance(raw_bookmarks, list) or not isinstance(raw_cats, list):
        raise SystemExit('ERROR: unexpected data shape (bookmarks/categories must be lists)')

    bookmarks = clean_bookmarks(raw_bookmarks)
    cats = clean_categories(raw_cats)
    new_n = len(bookmarks)
    if new_n == 0:
        raise SystemExit('ERROR: source contains no active bookmarks')
    print(f'新数据：raw {len(raw_bookmarks)} → 有效 {new_n} | categories {len(cats)}')

    prev = load_previous(out_path)
    if prev is not None:
        prev_bm = prev.get('bookmarks', [])
        prev_cats = prev.get('categories', [])
        prev_n = active_count(prev_bm)
        print(f'旧数据：bookmarks {len(prev_bm)}（有效 {prev_n}）| categories {len(prev_cats)}')

        shrunk = prev_n >= MIN_BASE and new_n < prev_n * SHRINK_RATIO
        if shrunk:
            if force:
                print(f'WARN: 有效书签 {prev_n} → {new_n}，已按 force 继续')
            else:
                raise SystemExit(
                    f'ERROR: 有效书签 {prev_n} → {new_n}，降幅超过 {int((1 - SHRINK_RATIO) * 100)}%，已中止。'
                    '确认是有意删除的话，重新运行并勾选 force。'
                )

        if len(prev_cats) > 0 and len(cats) == 0:
            if force:
                print(f'WARN: 分类数 {len(prev_cats)} → 0，已按 force 继续')
            else:
                raise SystemExit(
                    f'ERROR: 分类数 {len(prev_cats)} → 0，已中止。'
                    '确认是有意清空分类的话，重新运行并勾选 force。'
                )

        same = canon(prev_bm) == canon(bookmarks) and canon(prev_cats) == canon(cats)
        if same:
            print('数据无变化，不写文件')
            return False

    os.makedirs(data_dir, exist_ok=True)
    data = {
        'bookmarks': bookmarks,
        'categories': cats,
        'updatedAt': datetime.now(timezone.utc).isoformat(),
    }
    raw = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    tmp_path = out_path + '.tmp'
    with open(tmp_path, 'wb') as f:
        f.write(raw)
    os.replace(tmp_path, out_path)
    print(f'Saved OK: {len(raw)} B')
    return True


def main():
    sync()


if __name__ == '__main__':
    main()
