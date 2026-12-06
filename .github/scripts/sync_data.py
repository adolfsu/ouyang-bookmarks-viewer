"""合并 WebDAV 拉下来的两个 JSON，压缩后加密写入 data/encrypted.json。

- 先用同一密码解密旧文件：书签与分类都没变化就不写文件（流水线随后不会提交）
- 有效书签数相比旧版骤减时中止，防止 WebDAV 异常返回的空数据覆盖线上数据
- 输出 v2 格式：明文先 gzip 再 AES-GCM；前端同时兼容 v1（未压缩）

日志只打印数量，不打印任何书签内容。
"""
import base64
import gzip
import json
import os
from datetime import datetime, timezone

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

DATA_DIR = os.environ.get('DATA_DIR', 'data')
OUT_PATH = os.path.join(DATA_DIR, 'encrypted.json')
SALT = b'ouyang-bookmarks-fixed-salt-v1'
ITERATIONS = 100000
FORMAT_VERSION = 2

# 旧版至少有 MIN_BASE 条时，新数据少于旧数据的 SHRINK_RATIO 即中止；新数据为 0 条一律中止
SHRINK_RATIO = 0.7
MIN_BASE = 20


def derive_key(pwd, salt):
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ITERATIONS)
    return kdf.derive(pwd.encode('utf-8'))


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


def load_previous(pwd):
    """返回 (旧数据, 旧格式版本)；文件不存在或解密失败时返回 (None, None)。"""
    if not os.path.exists(OUT_PATH):
        print('旧数据：不存在')
        return None, None
    try:
        with open(OUT_PATH, encoding='utf-8') as f:
            enc = json.load(f)
        key = derive_key(pwd, base64.b64decode(enc['salt']))
        pt = AESGCM(key).decrypt(base64.b64decode(enc['iv']), base64.b64decode(enc['ct']), None)
        v = enc.get('v', 1)
        if v >= 2:
            pt = gzip.decompress(pt)
        return json.loads(pt.decode('utf-8')), v
    except Exception as e:  # 换过密码或文件损坏
        print(f'WARN: 旧数据无法解密（{type(e).__name__}），跳过变化比对与缩水检查')
        return None, None


def active_count(bookmarks):
    return sum(1 for b in bookmarks if not (isinstance(b, dict) and b.get('isDeleted')))


def canon(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def main():
    pwd = os.environ.get('BOOKMARK_PASSWORD', '')
    if not pwd:
        raise SystemExit('ERROR: BOOKMARK_PASSWORD secret is not set')
    force = os.environ.get('FORCE', '').lower() == 'true'

    meta = load_source('meta.json')
    cats = load_source('categories.json')
    bookmarks = meta.get('bookmarks', []) if isinstance(meta, dict) else meta
    if not isinstance(bookmarks, list) or not isinstance(cats, list):
        raise SystemExit('ERROR: unexpected data shape (bookmarks/categories must be lists)')

    new_n = active_count(bookmarks)
    print(f'新数据：bookmarks {len(bookmarks)}（有效 {new_n}）| categories {len(cats)}')

    prev, prev_v = load_previous(pwd)
    if prev is not None:
        prev_bm = prev.get('bookmarks', [])
        prev_n = active_count(prev_bm)
        print(f'旧数据：v{prev_v} | bookmarks {len(prev_bm)}（有效 {prev_n}）| categories {len(prev.get("categories", []))}')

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
        if same and prev_v == FORMAT_VERSION:
            print('数据无变化，不写文件')
            return

    data = {
        'bookmarks': bookmarks,
        'categories': cats,
        'updatedAt': datetime.now(timezone.utc).isoformat(),
    }
    raw = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    packed = gzip.compress(raw, compresslevel=9, mtime=0)

    iv = os.urandom(12)
    ct = AESGCM(derive_key(pwd, SALT)).encrypt(iv, packed, None)
    out = {
        'v': FORMAT_VERSION,
        'salt': base64.b64encode(SALT).decode(),
        'iv': base64.b64encode(iv).decode(),
        'ct': base64.b64encode(ct).decode(),
    }
    with open(OUT_PATH, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False)
    print(f'Encrypted OK：明文 {len(raw)} B → gzip {len(packed)} B → 文件 {os.path.getsize(OUT_PATH)} B')


if __name__ == '__main__':
    main()
