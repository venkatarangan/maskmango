# Vendored ONNX models (photos: faces, number plates, small text)

These files are served from our own origin (copied to `/vision/` by `scripts/copy-assets.mjs`), loaded only when a
photo or scanned page is searched, and run with onnxruntime-web (one thread, no proxy). They are downloaded once and
cached by the service worker, never precached. Nothing is ever fetched from another site.

| File here | Served as | Size | sha256 | Source | Licence |
|---|---|---|---|---|---|
| `yunet-2026may.onnx` | `/vision/yunet.onnx` | 229,738 | `ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0` | OpenCV Zoo `models/face_detection_yunet/face_detection_yunet_2026may.onnx` (repo commit `26cc381e4d2594bb9f47a26eb8fd96c94a13660d`, 2026-05-22). A dynamic-input re-export of `face_detection_yunet_2023mar.onnx`, which is YuNet from ShiqiYu/libfacedetection.train. | MIT (`LICENSE-yunet-MIT.txt`, from the Zoo folder) |
| `plate-detector-small-int8.onnx` | `/vision/plate-detector.onnx` | 7,104,569 | `ff35cd3fc3373a4e93f02e7b352830befceaa20629c1718dca0bf3fb3039b9a2` | Hugging Face `tinylens/license-plate-detector-small`, `onnx/model_quantized.onnx` (repo revision `1b6f82f3be16c1fa1214576807721202275357e7`). D-FINE nano (`ustc-community/dfine-nano-coco`, Apache-2.0) fine-tuned on Open Images plate boxes (CC BY 4.0, Google; images CC BY 2.0). | Apache-2.0 (`LICENSE-Apache-2.0.txt`); training data credit in `THIRD_PARTY_NOTICES.md` |
| `ppocr-v4-det.onnx` | `/vision/ppocr-det.onnx` | 4,745,517 | `d2a7720d45a54257208b1e13e36a8479894cb74155a5efe29462512d42f49da9` | Hugging Face `SWHL/RapidOCR`, `PP-OCRv4/ch_PP-OCRv4_det_infer.onnx` (repo revision `1cfba2e90fc938db55889873735088de210cc173`): PaddleOCR PP-OCRv4 mobile text detection (DBNet) converted to ONNX. | Apache-2.0 (PaddleOCR and the RapidOCR conversions) |
| `ppocr-v3-en-rec.onnx` | `/vision/ppocr-rec.onnx` | 8,967,018 | `ef7abd8bd3629ae57ea2c28b425c1bd258a871b93fd2fe7c433946ade9b5d9ea` | Same repository and revision, `PP-OCRv3/en_PP-OCRv3_rec_infer.onnx`: PaddleOCR PP-OCRv3 English recognition. | Apache-2.0 |
| `ppocr-en-dict.txt` | `/vision/ppocr-dict.txt` | 190 | `5662df9d2d03f0e8ca0d3b0649d6acbab904b6a14b3d3521463c71c37c668ce3` | PaddleOCR `ppocr/utils/en_dict.txt` (the recogniser's 95 characters; class 0 is the CTC blank, the last class a space). | Apache-2.0 |

Downloaded 2026-12-09. To refresh a file, download it from the URL pattern above, check the sha256, and update this table.

## Notes on the choices

* **Faces: YuNet.** On the owner's photo samples YuNet found 7, 13 and 9 faces where BlazeFace (the previous detector,
  Apache-2.0, MediaPipe) found 2 in total; on the synthetic fixtures and on the owner's ID samples it found every face
  BlazeFace found and more (small ghost photos on passports, two cards BlazeFace missed). BlazeFace and the 15 MB
  MediaPipe runtime were therefore removed.
* **Plates: not YOLO.** The popular plate detectors are Ultralytics YOLO models (AGPL-3.0) or were trained with
  WongKinYiu's YOLOv9 code (GPL-3.0; `ankandrew/open-image-models` ships such weights under an MIT repository
  licence, but the checkpoints load as `models.yolo.DetectionModel` from that GPL code base). They were rejected. The
  D-FINE model above has Apache-2.0 weights, an Apache-2.0 base model and an openly licensed training set.
  It is published by an individual Hugging Face account, so its provenance rests on the model card; the checkpoint
  is pinned here by revision and sha256.
* **Small text.** PaddleOCR's detector finds text lines at any angle; its English recogniser reads the blurred,
  odd-fonted digits on signs far better than Tesseract does (Tesseract stays the page reader). Both are Apache-2.0.
