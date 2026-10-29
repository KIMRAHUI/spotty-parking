"""ONNX 모델의 단어장 표(model.embed_tokens.weight)에서 남길 줄만 잘라 새 모델로 저장."""
import json
import numpy as np
import onnx
from onnx import numpy_helper

kept = json.load(open('small/kept_ids.json'))
m = onnx.load('orig/onnx/model_fp16.onnx', load_external_data=True)
g = m.graph
for i, t in enumerate(g.initializer):
    if t.name == 'model.embed_tokens.weight':
        w = numpy_helper.to_array(t)
        print('원래', w.shape, w.dtype)
        nw = np.ascontiguousarray(w[np.array(kept)])
        g.initializer[i].CopyFrom(numpy_helper.from_array(nw, t.name))
        print('잘라낸 뒤', nw.shape)
# 출력·중간값에 남은 원래 단어 수(262144) 표시를 새 단어 수로 바꾼다
for vi in list(g.output) + list(g.value_info):
    for d in vi.type.tensor_type.shape.dim:
        if d.dim_value == 262144:
            d.dim_value = len(kept)
import os
# 기존 데이터 파일이 있으면 onnx 가 뒤에 이어 붙여 두 배가 되므로 먼저 지운다
for f in ('small/onnx/model_fp16.onnx', 'small/onnx/model_fp16.onnx_data'):
    if os.path.exists(f):
        os.remove(f)
onnx.save_model(m, 'small/onnx/model_fp16.onnx', save_as_external_data=True, all_tensors_to_one_file=True,
                location='model_fp16.onnx_data', size_threshold=1024)
print('저장 완료')
