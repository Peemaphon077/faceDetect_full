import base64
import io
import os
from dataclasses import dataclass
from pathlib import Path
from typing import List, Optional

import joblib
import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image, ImageOps
from pydantic import BaseModel


TORCH_CACHE_DIR = Path(__file__).resolve().parent / ".torch_cache"
os.environ.setdefault("TORCH_HOME", str(TORCH_CACHE_DIR))
os.environ.setdefault("TORCH_MODEL_ZOO", str(TORCH_CACHE_DIR))
TORCH_CACHE_DIR.mkdir(parents=True, exist_ok=True)


try:  # Heavy deps (torch, facenet_pytorch)
    import torch
    from facenet_pytorch import InceptionResnetV1, MTCNN
except Exception as exc:  # pragma: no cover - inform user in runtime
    torch = None  # type: ignore
    InceptionResnetV1 = None  # type: ignore
    MTCNN = None  # type: ignore
    print(f"⚠️ ไม่สามารถโหลด torch/facenet_pytorch ได้: {exc}")


MIN_FACE_SCORE = 0.90
MIN_CLASS_CONFIDENCE = 0.60


app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=True,
    allow_methods=["POST", "OPTIONS"],
    allow_headers=["*"],
)


@dataclass
class ModelBundle:
    detector: Optional[MTCNN]
    embedder: Optional[InceptionResnetV1]
    device: Optional["torch.device"]


FACE_PIPELINE_ERROR: Optional[str] = None


def _load_face_pipeline() -> ModelBundle:
    global FACE_PIPELINE_ERROR
    if torch is None or MTCNN is None or InceptionResnetV1 is None:
        FACE_PIPELINE_ERROR = "torch_dependencies_unavailable"
        return ModelBundle(None, None, None)

    try:
        device = torch.device("cuda:0" if torch.cuda.is_available() else "cpu")
        detector = MTCNN(
            image_size=160,
            margin=10,
            keep_all=True,
            post_process=True,
            device=device,
        )
        embedder = InceptionResnetV1(pretrained="vggface2").eval().to(device)
        print(f"✅ โหลดโมเดล Facenet สำเร็จบน {device}")
        FACE_PIPELINE_ERROR = None
        return ModelBundle(detector, embedder, device)
    except Exception as exc:  # pragma: no cover - runtime warning only
        FACE_PIPELINE_ERROR = str(exc)
        print(f"⚠️ โหลด Facenet pipeline ไม่สำเร็จ: {exc}")
        return ModelBundle(None, None, None)


FACE_PIPELINE = _load_face_pipeline()


MODEL_PATH = "face_classifier2.pkl"
try:
    clf = joblib.load(MODEL_PATH)
    print(f"✅ โหลดโมเดลจำแนกสำเร็จ: {MODEL_PATH}")
except Exception as exc:
    print(f"⚠️ โหลดโมเดลจำแนกไม่สำเร็จ: {exc}")

    class DummyClassifier:
        classes_: np.ndarray = np.array(["unknown"])

        def predict(self, X):  # type: ignore[no-untyped-def]
            return np.array(["unknown"] * len(X))

        def predict_proba(self, X):  # type: ignore[no-untyped-def]
            return np.ones((len(X), 1))

        @property
        def n_features_in_(self) -> int:  # type: ignore[override]
            return 512

    clf = DummyClassifier()


class InputData(BaseModel):
    image_base64: str


def _decode_image(data: str) -> bytes:
    payload = data.split(",", 1)[1] if "," in data else data
    try:
        return base64.b64decode(payload, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"invalid_base64: {exc}") from exc


def _ensure_face_pipeline() -> ModelBundle:
    if not FACE_PIPELINE.detector or not FACE_PIPELINE.embedder or not FACE_PIPELINE.device:
        detail = "face_pipeline_unavailable"
        if FACE_PIPELINE_ERROR:
            detail += f": {FACE_PIPELINE_ERROR}"
        raise HTTPException(status_code=503, detail=detail)
    return FACE_PIPELINE


def _extract_faces(raw: bytes) -> List[dict]:
    bundle = _ensure_face_pipeline()
    detector = bundle.detector
    embedder = bundle.embedder
    device = bundle.device
    assert detector and embedder and device  # for type checkers

    try:
        image = Image.open(io.BytesIO(raw)).convert("RGB")
        image = ImageOps.exif_transpose(image)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"invalid_image: {exc}") from exc

    width, height = image.size
    boxes, probs = detector.detect(image)
    if boxes is None or probs is None:
        return []

    selected = [
        (box, score)
        for box, score in zip(boxes, probs)
        if score is not None and score >= MIN_FACE_SCORE
    ]
    if not selected:
        return []

    crop_boxes = np.stack([box for box, _ in selected])
    faces_tensor = detector.extract(image, crop_boxes, save_path=None)
    if faces_tensor is None:
        return []

    if isinstance(faces_tensor, list):  # older facenet-pytorch versions
        faces_tensor = torch.stack(faces_tensor)

    faces_tensor = faces_tensor.to(device)
    with torch.no_grad():
        embeddings = embedder(faces_tensor).cpu().numpy()

    norms = np.linalg.norm(embeddings, axis=1, keepdims=True)
    norms[norms == 0] = 1.0
    embeddings = embeddings / norms

    detections = []
    for (box, score), embedding in zip(selected, embeddings):
        x1, y1, x2, y2 = box.tolist()
        x1 = float(np.clip(x1, 0, width))
        y1 = float(np.clip(y1, 0, height))
        x2 = float(np.clip(x2, 0, width))
        y2 = float(np.clip(y2, 0, height))
        if x2 < x1:
            x1, x2 = x2, x1
        if y2 < y1:
            y1, y2 = y2, y1

        box_norm = {
            "x": float(np.clip(x1 / width, 0.0, 1.0)) if width else 0.0,
            "y": float(np.clip(y1 / height, 0.0, 1.0)) if height else 0.0,
            "width": float(np.clip((x2 - x1) / width, 0.0, 1.0)) if width else 0.0,
            "height": float(np.clip((y2 - y1) / height, 0.0, 1.0)) if height else 0.0,
        }

        detections.append(
            {
                "embedding": embedding.astype(np.float32),
                "face_score": float(score),
                "box": box_norm,
            }
        )

    return detections


def _classify_embeddings(detections: List[dict]) -> List[dict]:
    if not detections:
        return []

    embeddings = np.stack([det["embedding"] for det in detections])

    try:
        labels = clf.predict(embeddings)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"classifier_predict_error: {exc}") from exc

    confidences: List[Optional[float]] = [None] * len(detections)
    if hasattr(clf, "predict_proba"):
        try:
            probs = clf.predict_proba(embeddings)
            for idx, row in enumerate(probs):
                if row.size == 0:
                    continue
                best = int(np.argmax(row))
                confidences[idx] = float(row[best])
        except Exception as exc:
            print(f"⚠️ ไม่สามารถคำนวณ confidence ได้: {exc}")

    enriched = []
    for det, label, confidence in zip(detections, labels, confidences):
        lbl = str(label)
        conf = confidence
        if conf is not None and conf < MIN_CLASS_CONFIDENCE:
            lbl = "unknown"
        enriched.append(
            {
                "label": lbl,
                "confidence": conf,
                "face_score": det["face_score"],
                "box": det["box"],
            }
        )

    enriched.sort(key=lambda item: (item["confidence"] or 0.0), reverse=True)
    return enriched


@app.post("/predict")
def predict(data: InputData):
    raw = _decode_image(data.image_base64)
    detections = _extract_faces(raw)
    results = _classify_embeddings(detections)

    if not results:
        return {
            "prediction": None,
            "confidence": None,
            "boxes": [],
        }

    top = results[0]
    boxes = [
        {
            "x": det["box"]["x"],
            "y": det["box"]["y"],
            "width": det["box"]["width"],
            "height": det["box"]["height"],
            "label": det["label"],
            "confidence": det["confidence"],
            "face_score": det["face_score"],
        }
        for det in results
    ]

    return {
        "prediction": top["label"],
        "confidence": top["confidence"],
        "boxes": boxes,
    }
