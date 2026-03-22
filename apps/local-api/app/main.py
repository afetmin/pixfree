import io
import os
import socket
import time
from hashlib import sha256
from datetime import UTC, datetime
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Request, Response, status

from app.logging_utils import write_request_log
from app.model import default_model_path, generate_image
from app.schemas import GenerateRequest

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

app = FastAPI(title="Pixfree Local API")


def get_settings() -> dict[str, str]:
    base_dir = Path(__file__).resolve().parents[1]
    return {
        "model_id": os.getenv("MODEL_ID", default_model_path()),
        "shared_secret": os.getenv("LOCAL_API_SHARED_SECRET", "replace-me"),
        "log_dir": os.getenv("LOG_DIR", str(base_dir / "logs")),
        "output_dir": os.getenv("OUTPUT_DIR", str(base_dir / "outputs")),
    }


def save_output_image(output_dir: str, received_at: datetime, request_id: str, content: bytes) -> tuple[str, str]:
    target_dir = Path(output_dir) / received_at.date().isoformat()
    target_dir.mkdir(parents=True, exist_ok=True)

    target_path = target_dir / f"{request_id}.png"
    target_path.write_bytes(content)

    return str(target_path), sha256(content).hexdigest()


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/generate")
def generate(
    payload: GenerateRequest,
    request: Request,
    x_local_api_secret: str | None = Header(default=None),
) -> Response:
    settings = get_settings()
    if x_local_api_secret != settings["shared_secret"]:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="invalid shared secret")

    received_at = datetime.now(UTC)
    log_path = Path(settings["log_dir"]) / f"requests-{received_at.date().isoformat()}.jsonl"
    started_at = time.perf_counter()

    try:
        image = generate_image(
            settings["model_id"],
            prompt=payload.prompt,
            width=payload.width,
            height=payload.height,
            steps=payload.steps,
            seed=payload.seed,
        )

        buffer = io.BytesIO()
        image.save(buffer, format="PNG")
        content = buffer.getvalue()
        result_path, result_sha256 = save_output_image(
            settings["output_dir"],
            received_at,
            payload.request_id,
            content,
        )
        write_request_log(
            log_path,
            {
                "request_id": payload.request_id,
                "job_id": payload.job_id,
                "received_at": received_at.isoformat(),
                "prompt": payload.prompt,
                "width": payload.width,
                "height": payload.height,
                "steps": payload.steps,
                "seed": payload.seed,
                "caller": request.client.host if request.client else socket.gethostname(),
                "status": "done",
                "duration_ms": round((time.perf_counter() - started_at) * 1000, 2),
                "error_message": None,
                "output_bytes": len(content),
                "result_mime_type": "image/png",
                "result_path": result_path,
                "result_sha256": result_sha256,
            },
        )
        return Response(content=content, media_type="image/png")
    except Exception as exc:  # pragma: no cover - runtime path
        write_request_log(
            log_path,
            {
                "request_id": payload.request_id,
                "job_id": payload.job_id,
                "received_at": received_at.isoformat(),
                "prompt": payload.prompt,
                "width": payload.width,
                "height": payload.height,
                "steps": payload.steps,
                "seed": payload.seed,
                "caller": request.client.host if request.client else socket.gethostname(),
                "status": "failed",
                "duration_ms": round((time.perf_counter() - started_at) * 1000, 2),
                "error_message": str(exc),
                "output_bytes": 0,
                "result_mime_type": None,
                "result_path": None,
                "result_sha256": None,
            },
        )
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="generation failed") from exc
