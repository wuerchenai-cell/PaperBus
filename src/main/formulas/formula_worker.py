"""Single offline image-to-TeX request. No server, downloads or screen access."""
import base64,hashlib,io,json,os,socket,sys
from pathlib import Path

ROOT=Path(__file__).resolve().parent
_job=None
def constrain_process():
    global _job
    if os.name!='nt':return
    import ctypes as c
    from ctypes import wintypes as w
    class IO(c.Structure):_fields_=[(name,c.c_ulonglong) for name in ['read_ops','write_ops','other_ops','read_bytes','write_bytes','other_bytes']]
    class Basic(c.Structure):_fields_=[('process_time',c.c_longlong),('job_time',c.c_longlong),('flags',w.DWORD),('min_working',c.c_size_t),('max_working',c.c_size_t),('active',w.DWORD),('affinity',c.c_size_t),('priority',w.DWORD),('scheduling',w.DWORD)]
    class Extended(c.Structure):_fields_=[('basic',Basic),('io',IO),('process_memory',c.c_size_t),('job_memory',c.c_size_t),('peak_process',c.c_size_t),('peak_job',c.c_size_t)]
    kernel=c.WinDLL('kernel32',use_last_error=True)
    kernel.CreateJobObjectW.argtypes=[c.c_void_p,w.LPCWSTR];kernel.CreateJobObjectW.restype=w.HANDLE
    kernel.GetCurrentProcess.restype=w.HANDLE
    kernel.SetInformationJobObject.argtypes=[w.HANDLE,c.c_int,c.c_void_p,w.DWORD];kernel.SetInformationJobObject.restype=w.BOOL
    kernel.AssignProcessToJobObject.argtypes=[w.HANDLE,w.HANDLE];kernel.AssignProcessToJobObject.restype=w.BOOL
    _job=kernel.CreateJobObjectW(None,None);limits=Extended();limits.basic.flags=0x2000|0x100|0x8;limits.basic.active=1;limits.process_memory=1536*1024*1024
    if not _job or not kernel.SetInformationJobObject(_job,9,c.byref(limits),c.sizeof(limits)) or not kernel.AssignProcessToJobObject(_job,kernel.GetCurrentProcess()):raise ValueError('FORMULA_RESOURCE_GUARD_UNAVAILABLE')
for key in ['HF_HUB_OFFLINE','TRANSFORMERS_OFFLINE']:os.environ[key]='1'
os.environ['PYTHONDONTWRITEBYTECODE']='1'
for key in ['OMP_NUM_THREADS','OPENBLAS_NUM_THREADS','MKL_NUM_THREADS']:os.environ[key]='2'
def network_forbidden(*args,**kwargs):raise RuntimeError('FORMULA_NETWORK_DISABLED')
socket.create_connection=network_forbidden
socket.socket.connect=network_forbidden
socket.socket.connect_ex=network_forbidden

def run():
    constrain_process()
    raw=sys.stdin.buffer.read(28*1024*1024+1)
    if len(raw)>28*1024*1024:raise ValueError('FORMULA_INPUT_LIMIT')
    request=json.loads(raw)
    if not isinstance(request,dict) or set(request)!={'version','requestId','sha256','imageBase64'} or request['version']!=1:raise ValueError('FORMULA_INVALID_REQUEST')
    data=base64.b64decode(request['imageBase64'],validate=True)
    if not 1<=len(data)<=20*1024*1024:raise ValueError('FORMULA_INPUT_LIMIT')
    if hashlib.sha256(data).hexdigest()!=request['sha256']:raise ValueError('FORMULA_SOURCE_MISMATCH')
    names={'image_resizer.onnx','encoder.onnx','decoder.onnx','tokenizer.json'}
    manifest=json.loads((ROOT/'models.manifest.json').read_text(encoding='utf-8'))
    if not isinstance(manifest,list) or {row['name'] for row in manifest}!=names or len(manifest)!=4:raise ValueError('FORMULA_MODELS_UNAVAILABLE')
    for row in manifest:
        model=(ROOT/'models'/row['name']).resolve()
        if model.parent!=(ROOT/'models').resolve() or model.stat().st_size!=row['bytes']:raise ValueError('FORMULA_MODEL_MISMATCH')
        sha=hashlib.sha256()
        with model.open('rb') as stream:
            while chunk:=stream.read(1024*1024):sha.update(chunk)
        if sha.hexdigest()!=row['sha256']:raise ValueError('FORMULA_MODEL_MISMATCH')
    from PIL import Image
    Image.MAX_IMAGE_PIXELS=4_000_000
    with Image.open(io.BytesIO(data)) as image:
        if image.format not in ['PNG','JPEG'] or image.width<1 or image.height<1 or image.width*image.height>4_000_000:raise ValueError('FORMULA_IMAGE_LIMIT')
        image.verify()
    from importlib.metadata import version
    if version('rapid-latex-ocr')!='0.0.9':raise ValueError('FORMULA_ENGINE_VERSION_MISMATCH')
    # Never omit these arguments: the upstream defaults download missing models.
    from contextlib import redirect_stdout
    with redirect_stdout(sys.stderr):
        import onnxruntime
        onnxruntime.disable_telemetry_events()
        from rapid_latex_ocr import LaTeXOCR
        import importlib
        module=importlib.import_module('rapid_latex_ocr.utils_load')
        original_session=module.OrtInferSession
        class CpuSession(original_session):
            def __init__(self,model_path,num_threads=2):super().__init__(model_path,num_threads=2)
        # Explicit adaptation of the known local dependency; no vendor files changed.
        for name in ['rapid_latex_ocr.main','rapid_latex_ocr.models','rapid_latex_ocr.utils_load']:importlib.import_module(name).OrtInferSession=CpuSession
        engine=LaTeXOCR(image_resizer_path=str(ROOT/'models/image_resizer.onnx'),encoder_path=str(ROOT/'models/encoder.onnx'),decoder_path=str(ROOT/'models/decoder.onnx'),tokenizer_json=str(ROOT/'models/tokenizer.json'))
        latex,elapsed=engine(data)
    if not isinstance(latex,str) or not latex.strip() or len(latex)>20000:raise ValueError('FORMULA_OUTPUT_INVALID')
    return {'status':'recognized','requestId':request['requestId'],'sha256':request['sha256'],'latex':latex.strip(),'engine':'RapidLaTeXOCR 0.0.9 / ONNXRuntime CPU','elapsedMs':round(elapsed*1000),'verification':'unreviewed'}

try:
    result=run()
except Exception as error:
    code=str(error)
    if not code.startswith('FORMULA_') or len(code)>80:code='FORMULA_RECOGNITION_FAILED'
    result={'status':'error','code':code}
sys.stdout.write(json.dumps(result,ensure_ascii=True,separators=(',',':'))+'\n')
