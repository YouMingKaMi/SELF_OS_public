import runpy
import tempfile
import unittest
from pathlib import Path


class InstallationTest(unittest.TestCase):
    def test_python_patch_upgrades_keep_start_command_valid(self):
        choose = runpy.run_path(str(Path(__file__).with_name("install-macos.py")))["launch_python"]
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            python = root / "Cellar/python@3.14/3.14.5/bin/python3.14"
            python.parent.mkdir(parents=True)
            python.touch()
            self.assertEqual(choose(python), python)
            stable = root / "opt/python@3.14/bin/python3.14"
            stable.parent.mkdir(parents=True)
            stable.touch()
            self.assertEqual(choose(python), python)
            stable.unlink()
            stable.symlink_to(python)
            self.assertEqual(choose(python), stable)
            local = root / "venv/bin/python"
            local.parent.mkdir(parents=True)
            local.symlink_to(python)
            self.assertEqual(choose(local), local)
