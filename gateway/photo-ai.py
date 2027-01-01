# The AI of photo search. It reads one JSON object a line on stdin and answers one a line on stdout:
#   {"n":1,"image":"<path of a JPEG>"} or {"n":2,"text":"two cats"}  ->  {"n":1,"v":"<base64>"} or {"n":1,"error":"..."}
# and for an image also "x", the chance in 1000 that it is lewd (rounded up), by a second model.
# A vector is 768 int8, the unit vector times 127. The models load when they are first needed.
# It has no network code and reads only the model folder (argv[1]) and the pictures that it is asked about.
import base64, json, sys

M = sys.argv[1] if len(sys.argv) > 1 else ''
vision = nudity = text = tok = None

def session(name):
    import onnxruntime as o
    so = o.SessionOptions()
    so.intra_op_num_threads = 4
    return o.InferenceSession(f'{M}/{name}', so, providers=['CPUExecutionProvider'])

def unit(x):
    import numpy as np
    x = x.reshape(-1).astype('float64')
    x /= np.linalg.norm(x)
    return base64.b64encode(np.clip(np.rint(x * 127), -127, 127).astype('int8').tobytes()).decode()

def see(path):
    global vision, nudity
    import numpy as np
    from PIL import Image
    vision = vision or session('vision_model.onnx')
    nudity = nudity or session('nudity_model.onnx')
    im = Image.open(path).convert('RGB')
    def px(n):
        return ((np.asarray(im.resize((n, n), Image.BILINEAR), dtype=np.float32) / 255 - .5) / .5).transpose(2, 0, 1)[None]
    sfw, nsfw = nudity.run(['logits'], {'pixel_values': px(384)})[0].reshape(-1).astype('float64')
    return {'v': unit(vision.run(['pooler_output'], {'pixel_values': px(224)})[0]), 'x': int(np.ceil(1000 / (1 + np.exp(sfw - nsfw))))}

def read(q):
    global text, tok
    import numpy as np
    from tokenizers import Tokenizer
    text = text or session('text_model_quantized.onnx')
    tok = tok or Tokenizer.from_file(f'{M}/tokenizer.json').compile()
    ids = (tok.encode(q.lower()).ids[:64] + [0] * 64)[:64]
    return unit(text.run(['pooler_output'], {'input_ids': np.array([ids], dtype=np.int64)})[0])

for line in sys.stdin:
    n = None
    try:
        r = json.loads(line)
        n = r['n']
        out = {'n': n, **(see(r['image']) if 'image' in r else {'v': read(r['text'])})}
    except Exception as e:
        out = {'n': n, 'error': str(e)[:200]}
    sys.stdout.write(json.dumps(out) + '\n')
    sys.stdout.flush()
