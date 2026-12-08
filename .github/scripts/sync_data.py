"""合并 WebDAV 书签，写入免密码页面使用的 data/bookmarks.json。"""
import json
import os
from datetime import datetime, timezone

DATA_DIR = os.environ.get('DATA_DIR', 'data')
OUT_PATH = os.path.join(DATA_DIR, 'bookmarks.json')
# 旧版至少有 MIN_BASE 条时，新数据少于旧数据的 SHRINK_RATIO 即中止；新数据为 0 条一律中止
SHRINK_RATIO = 0.7
MIN_BASE = 20


def load_source(name):
    path = os.path.join(DATA_DIR, name)
    if not os.path.exists(path) or os.path.getsize(path) == 0:
        raise SystemExit(f'ERROR: {path} missing or empty')
    with open(path, encoding='utf-8') as f:
        head = f.read(200).strip()
        if not head.startswith('{') and not head.startswith('['):
            raise SystemExit(f'ERROR: {path} does not look like JSON')
        f.seek(0)
        return json.load(f)


def load_previous():
    if not os.path.exists(OUT_PATH):
        return None
    with open(OUT_PATH, encoding='utf-8') as f:
        data = json.load(f)
    if not isinstance(data.get('bookmarks'), list) or not isinstance(data.get('categories'), list):
        raise SystemExit('ERROR: invalid previous bookmarks data')
    return data


def active_count(bookmarks):
    return sum(1 for b in bookmarks if not (isinstance(b, dict) and b.get('isDeleted')))


def canon(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def main():
    force = os.environ.get('FORCE', '').lower() == 'true'

    meta = load_source('meta.json')
    cats = load_source('categories.json')
    bookmarks = meta.get('bookmarks', []) if isinstance(meta, dict) else meta
    if not isinstance(bookmarks, list) or not isinstance(cats, list):
        raise SystemExit('ERROR: unexpected data shape (bookmarks/categories must be lists)')

    new_n = active_count(bookmarks)
    if new_n == 0:
        raise SystemExit('ERROR: source contains no active bookmarks')
    print(f'新数据：bookmarks {len(bookmarks)}（有效 {new_n}）| categories {len(cats)}')

    prev = load_previous()
    if prev is not None:
        prev_bm = prev.get('bookmarks', [])
        prev_n = active_count(prev_bm)
        print(f'旧数据：bookmarks {len(prev_bm)}（有效 {prev_n}）| categories {len(prev.get("categories", []))}')

        shrunk = prev_n > 0 and (new_n == 0 or (prev_n >= MIN_BASE and new_n < prev_n * SHRINK_RATIO))
        if shrunk:
            if force:
                print(f'WARN: 有效书签 {prev_n} → {new_n}，已按 force 继续')
            else:
                raise SystemExit(
                    f'ERROR: 有效书签 {prev_n} → {new_n}，降幅超过 {int((1 - SHRINK_RATIO) * 100)}%，已中止。'
                    '确认是有意删除的话，重新运行并勾选 force。'
                )

        same = canon(prev_bm) == canon(bookmarks) and canon(prev.get('categories', [])) == canon(cats)
        if same:
            print('数据无变化，不写文件')
            return

    data = {
        'bookmarks': bookmarks,
        'categories': cats,
        'updatedAt': datetime.now(timezone.utc).isoformat(),
    }
    raw = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    with open(OUT_PATH + '.tmp', 'wb') as f:
        f.write(raw)
    os.replace(OUT_PATH + '.tmp', OUT_PATH)
    print(f'Saved OK: {len(raw)} B')


if __name__ == "__main__":
    main()
