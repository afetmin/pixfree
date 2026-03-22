import importlib.util
import logging
import os
from functools import lru_cache
from pathlib import Path

import torch
from diffusers import ZImagePipeline
from PIL import Image

logger = logging.getLogger(__name__)


def _env_flag(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _configure_torch_runtime() -> None:
    torch.backends.cuda.matmul.allow_tf32 = True
    torch.backends.cudnn.allow_tf32 = True
    torch.set_float32_matmul_precision("high")

    if hasattr(torch, "_inductor"):
        torch._inductor.config.conv_1x1_as_mm = True
        torch._inductor.config.coordinate_descent_tuning = True
        torch._inductor.config.coordinate_descent_check_all_directions = True
        torch._inductor.config.epilogue_fusion = False


def _configure_attention_backend(pipeline: ZImagePipeline) -> None:
    attention_backend = os.getenv("ZIMAGE_ATTENTION_BACKEND", "flash").strip()
    if not attention_backend:
        return
    if attention_backend == "flash" and importlib.util.find_spec("flash_attn") is None:
        logger.info("flash attention is unavailable on this environment; using default attention backend")
        return

    try:
        pipeline.transformer.set_attention_backend(attention_backend)
        logger.info("using attention backend: %s", attention_backend)
    except Exception as exc:  # pragma: no cover - runtime path
        logger.warning("failed to enable attention backend %s: %s", attention_backend, exc)


def _compile_transformer(pipeline: ZImagePipeline) -> None:
    if not _env_flag("ENABLE_TORCH_COMPILE", True):
        return
    if importlib.util.find_spec("triton") is None:
        logger.warning("skipping torch.compile because triton is not installed")
        return

    compile_mode = os.getenv("TORCH_COMPILE_MODE", "max-autotune").strip() or "max-autotune"
    try:
        pipeline.transformer = torch.compile(
            pipeline.transformer,
            mode=compile_mode,
            fullgraph=False,
        )
        logger.info("torch.compile enabled for transformer with mode=%s", compile_mode)
    except Exception as exc:  # pragma: no cover - runtime path
        logger.warning("failed to compile transformer: %s", exc)


@lru_cache(maxsize=1)
def load_pipeline(model_id: str) -> ZImagePipeline:
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA is required to load the generation pipeline")
    if not Path(model_id).exists():
        raise FileNotFoundError(f"model path does not exist: {model_id}")

    _configure_torch_runtime()
    pipeline = ZImagePipeline.from_pretrained(model_id, torch_dtype=torch.bfloat16)
    pipeline.to("cuda")
    _configure_attention_backend(pipeline)
    _compile_transformer(pipeline)
    return pipeline


def generate_image(
    model_id: str,
    *,
    prompt: str,
    width: int,
    height: int,
    steps: int,
    seed: int,
) -> Image.Image:
    pipeline = load_pipeline(model_id)
    generator = torch.Generator(device="cuda").manual_seed(seed)
    with torch.inference_mode():
        result = pipeline(
            prompt=prompt,
            width=width,
            height=height,
            num_inference_steps=steps,
            guidance_scale=0.0,
            generator=generator,
        )
    return result.images[0]


def default_model_path() -> str:
    return str(Path(__file__).resolve().parents[1] / "models" / "Z-Image-Turbo")
