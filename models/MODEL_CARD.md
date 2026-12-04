# TakeMate 표정 분석 모델

2026년 12월 5일부터 사용자 화면·대표 표정·코칭 요약에서는 경멸을 제외하고 7종을 사용한다. 사용자가 미소와 혼동되는 사례를 제기한 데 따른 표시 범위 조정이며 모델 재학습이나 오인식 해결 검증은 아니다. 원래 8종 softmax의 점수를 유지하고 경멸 항목만 제외하므로 합계가 100% 미만일 수 있다. 다른 감정으로 점수를 배분하거나 재정규화하지 않는다. 남은 후보의 점수가 낮으면 대표 표정을 보류한다. 모델의 원래 출력 순서와 V/A는 유지한다.

2026년 12월 4일 기준으로 EmotiEffLib의 사전학습 EmotiEffNet-B0 멀티태스크 모델을 사용한다. MediaPipe는 얼굴 위치와 랜드마크를 추적하고, EmotiEffNet은 잘라낸 얼굴 이미지에서 표정과 V/A를 출력한다. 실행은 ONNX Runtime Web의 WebAssembly 백엔드에서 진행한다.

## 모델 파일과 출처

- 파일은 `enet_b0_8_va_mtl.onnx`이며 크기는 16,049,834바이트다.
- 원본 저장소 커밋은 `8de2d590c5d6174cd6c381848db64da54daff46f`다.
- SHA-256은 `c43e056ad388d4a8dc911832b8291435b2af537f967e5870ebd731574ec7e812`다.
- 모델은 수정 없이 포함했다. 출처 저장소의 Apache-2.0 라이선스 전문을 `LICENSE.EmotiEffLib.txt`에 포함한다. [모델 원본](https://github.com/sb-ai-lab/EmotiEffLib/blob/8de2d590c5d6174cd6c381848db64da54daff46f/models/affectnet_emotions/onnx/enet_b0_8_va_mtl.onnx)

## 입력과 출력

입력은 RGB 얼굴 영역을 224×224로 조절한 뒤 0~1로 변환한다. 채널별 평균 [0.485, 0.456, 0.406]과 표준편차 [0.229, 0.224, 0.225]를 적용하고 NCHW 형식으로 전달한다. 출력 앞 8개 로짓은 분노, 경멸, 혐오, 두려움, 기쁨, 중립, 슬픔, 놀람 순서다. 표정 점수에는 softmax를 적용하고 마지막 두 값은 Valence와 Arousal로 사용한다. [공식 전처리와 클래스 정의](https://github.com/sb-ai-lab/EmotiEffLib/blob/8de2d590c5d6174cd6c381848db64da54daff46f/emotiefflib/facial_analysis.py), [학습 코드의 V/A 출력 정의](https://github.com/sb-ai-lab/EmotiEffLib/blob/8de2d590c5d6174cd6c381848db64da54daff46f/training_and_examples/affectnet/train_emotions-pytorch.ipynb)

개인 표정 등록은 필요하지 않다. 확신이 낮은 프레임에서도 모델 점수를 유지하고 대표 표정만 혼합으로 표시한다. 낮은 점수는 소수점으로 표시한다. 모델의 두려움 항목을 일반적인 긴장과 동일하게 해석하지 않는다.

## 검증 범위

FER+와 EmotiEffNet-B0를 로컬에서 비교하고, 브라우저에서 실제 MediaPipe 얼굴 자르기와 ONNX 추론까지 실행했다. 이 확인은 소수의 입력에서 구현을 검증한 것이며 전체 사용자에 대한 정확도 평가를 대신하지 않는다. 테스트에 사용한 개인 사진은 저장소에 포함하지 않았다. 조명, 머리 방향, 가림, 연기의 강도에 따라 분류가 달라질 수 있다.

V/A도 모델의 추정값이다. AI 코칭에는 대사와 장면 의도, 사용자 소감을 함께 사용한다.
