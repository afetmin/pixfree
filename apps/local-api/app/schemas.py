from pydantic import BaseModel, Field, field_validator


class GenerateRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=4000)
    width: int = Field(ge=256, le=1024)
    height: int = Field(ge=256, le=1024)
    steps: int = Field(ge=1, le=9)
    seed: int
    request_id: str = Field(min_length=1)
    job_id: str = Field(min_length=1)

    @field_validator("prompt")
    @classmethod
    def validate_prompt(cls, value: str) -> str:
        prompt = value.strip()
        if not prompt:
            raise ValueError("prompt is required")
        return prompt

    @field_validator("width", "height")
    @classmethod
    def validate_dimension_step(cls, value: int) -> int:
        if value % 64 != 0:
            raise ValueError("dimensions must be multiples of 64")
        return value
