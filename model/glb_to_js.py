"""Write a .glb as a JavaScript module holding its bytes in base64: models/monkey.glb -> models/monkey-glb.js.

The model viewer loads this copy because some hosts (such as Claude artifacts) don't serve .glb files.
The game itself loads the .glb. build_monkey.py calls this after every export.

  python glb_to_js.py <file.glb>
"""
import base64
import os
import sys


def write_js(glb_path):
    with open(glb_path, 'rb') as f:
        data = base64.b64encode(f.read()).decode('ascii')
    name = os.path.basename(glb_path)
    out = os.path.splitext(glb_path)[0] + '-glb.js'
    with open(out, 'w', newline='\n') as f:
        f.write(f'// {name} as base64, written by model/glb_to_js.py. Same bytes as models/{name}.\n')
        f.write(f'export default "{data}";\n')
    return out


if __name__ == '__main__':
    print(write_js(os.path.abspath(sys.argv[1])))
