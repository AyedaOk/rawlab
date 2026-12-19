"""Linux worker integration check: python3 tests/model_removal_check.py /path/to/rawlab-preview."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

with tempfile.TemporaryDirectory() as temporary:
    root = Path(temporary)
    env = dict(os.environ, XDG_CONFIG_HOME=str(root / 'config'), XDG_DATA_HOME=str(root / 'data'))

    def request(**payload):
        result = subprocess.run([sys.argv[1], '--serve'], input=json.dumps(payload) + '\n',
                                text=True, capture_output=True, env=env, timeout=20, check=True)
        return json.loads(result.stdout)

    local = root / 'personal.onnx'
    local.write_bytes(b'local model')
    assert request(operation='model_add', task='denoise', path=str(local), name='Personal',
                   adapter='rawnind-bayer-v1').get('saved')
    model = next(m for m in request(operation='settings')['denoise'] if m['name'] == 'Personal')
    assert request(operation='model_remove', task='denoise', id=model['id']).get('saved')
    assert local.read_bytes() == b'local model'

    managed = root / 'data/RawLab/RawLab/models/removal-test/1.0'
    managed.mkdir(parents=True)
    (managed / 'model.onnx').write_bytes(b'downloaded model')
    config = root / 'config/RawLab/RawLab.conf'
    config.write_text('[denoiseModels]\nsize=1\n1\\id=hf:removal-test\n1\\name=Removal test\n'
                      f'1\\path={managed}/model.onnx\n1\\sourceId=removal-test\n'
                      '1\\version=1.0\n1\\origin=verified\n1\\adapter=rawnind-bayer-v1\n')
    assert request(operation='model_remove', task='denoise', id='hf:removal-test', modelVersion='0.9').get('error')
    assert request(operation='model_remove', task='denoise', id='hf:removal-test').get('error')
    assert (managed / 'model.onnx').is_file()
    assert request(operation='model_remove', task='denoise', id='hf:removal-test', modelVersion='1.0').get('saved')
    assert not managed.exists()
    assert not request(operation='settings')['denoise']
    for task, list_key, active_key in [('depth', 'depth', 'activeDepthModelId'), ('mask', 'sam', 'activeSamModelId')]:
        def add_model(name):
            folder = root / f'{task}-{name}'
            folder.mkdir()
            files = [folder / 'encoder.onnx', folder / 'decoder.onnx'] if task == 'mask' else [folder / 'model.onnx']
            for file in files:
                file.write_bytes(b'model')
            assert request(operation='model_add', task=task, name=name, path=str(folder if task == 'mask' else files[0]),
                           adapter='sam21-split-v1' if task == 'mask' else 'depth-anything-v2-v1').get('saved')
            return next(m['id'] for m in request(operation='settings')[list_key] if m['name'] == name), files

        active, _ = add_model('active')
        _, missing = add_model('missing')
        fallback, _ = add_model('fallback')
        missing[0].unlink()
        assert request(operation='settings')[active_key] == active
        assert request(operation='model_remove', task=task, id=active).get('saved')
        assert request(operation='settings')[active_key] == fallback
        assert request(operation='model_remove', task=task, id=fallback).get('saved')
        assert request(operation='settings')[active_key] == ''
    print('Version-matched removal, local files, and active model fallback passed')
