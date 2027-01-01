"""The DeltaForceAPI script's own checks, and what a spec refresh reports as new (.claude/skills/deltaforce-api/scripts/dfapi.py)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / '.claude/skills/deltaforce-api/scripts'))
import dfapi  # noqa: E402


class DfapiTest(unittest.TestCase):
    def test_self_test(self):
        dfapi.self_test()

    def test_spec_changes(self):
        def spec(methods, fields):
            return dfapi.to_yaml({'paths': {f'/{m}': {'post': {}} for m in methods},
                                  'components': {'schemas': {'Item': {'properties': {f: {'type': 'string', 'enum': ['A_B']} for f in fields}}}}})
        self.assertEqual(dfapi.spec_changes(spec(['a', 'b'], ['id', 'old']), spec(['b', 'c'], ['id', 'new'])),
                         ['new: /c', 'new: Item.new', 'gone: /a', 'gone: Item.old'])
        self.assertEqual(dfapi.spec_changes(spec(['a'], ['id']), spec(['a'], ['id'])), [])

    def test_the_saved_spec_can_be_compared(self):
        names = dfapi.spec_names((dfapi.REFERENCE / 'api.yaml').read_text('utf-8'))
        self.assertTrue(any(name.endswith('/GetWeaponBuild') for name in names))
        self.assertTrue(any(name.endswith('GetWeaponBuildResponse.sharingCode') for name in names))


if __name__ == '__main__':
    unittest.main()
