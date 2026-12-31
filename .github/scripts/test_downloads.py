"""离线校验下载清单和实际交付的扩展文件。"""
import hashlib
import json
import posixpath
import re
import unittest
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
GROUPS = json.loads((ROOT / 'data/projects.json').read_text(encoding='utf-8'))['groups']
DOWNLOADS = {p['repo']: p['download'] for g in GROUPS for p in g['projects'] if 'download' in p}


class ProjectDownloads(unittest.TestCase):
    def test_desktop_assets(self):
        for repo, config in DOWNLOADS.items():
            if config['type'] != 'release':
                continue
            with self.subTest(repo=repo):
                self.assertRegex(config['fallback']['tag'], r'^v\d+\.\d+\.\d+$')
                self.assertGreater(config['fallback']['bytes'], 0)
                self.assertRegex(config['asset'].replace('{version}', '1.0.0'), r'^[\w.-]+\.exe$')

    def test_plugin_archives(self):
        expected = set()
        for repo, config in DOWNLOADS.items():
            if config['type'] != 'extension':
                continue
            with self.subTest(repo=repo):
                path = ROOT / 'downloads' / f"{repo}-v{config['version']}.zip"
                expected.add(path)
                self.assertRegex(config['commit'], r'^[a-f0-9]{40}$')
                self.assertEqual(path.stat().st_size, config['bytes'])
                self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), config['sha256'])
                with ZipFile(path) as archive:
                    self.check_files(archive, config['version'])
        self.assertEqual(set((ROOT / 'downloads').iterdir()), expected)

    def check_files(self, archive, version):
        self.assertIsNone(archive.testzip())
        self.assertFalse(archive.comment)
        files = set(archive.namelist())
        self.assertEqual(len(files), len(archive.infolist()))
        for item in archive.infolist():
            name = item.filename
            self.assertFalse(item.comment or item.extra or item.is_dir())
            self.assertRegex(name, r'^(?:[\w-]+/)*[\w-]+\.(?:js|html|css|png|json|md)$')
            self.assertNotRegex(name, r'(^|/)(tests?|tools|docs|bridge|data|node_modules)/')
            if name.endswith(('.json', '.md')):
                self.assertIn(name, {'manifest.json', 'Agent接入说明.md'})
            if name.endswith('.png'):
                self.assertRegex(name, r'^icons/icon\d+\.png$')
                continue
            text = archive.read(item).decode('utf-8-sig')
            self.assertNotRegex(text, r'(?i)(?:[a-z]:[\\/]+users[\\/]|/home/|/Users/|-----BEGIN [\w ]*PRIVATE KEY|github_pat_|ghp_[a-z0-9]{20,})')
            if name.endswith('.html'):
                for src in re.findall(r'<script\b[^>]*\bsrc=["\x27]([^"\x27]+)', text):
                    entry = posixpath.normpath(posixpath.join(posixpath.dirname(name), src))
                    self.assertIn(entry.lstrip('/'), files)
        manifest = json.loads(archive.read('manifest.json'))
        self.assertEqual(manifest['version'], version)
        self.assertEqual(manifest['manifest_version'], 3)
        entries = [manifest['background']['service_worker'], *manifest.get('icons', {}).values()]
        for script in manifest.get('content_scripts', []):
            entries.extend(script.get('js', []))
            entries.extend(script.get('css', []))
        for section, key in [('action', 'default_popup'), ('side_panel', 'default_path')]:
            if key in manifest.get(section, {}):
                entries.append(manifest[section][key])
        self.assertTrue(set(entries) <= files, set(entries) - files)
