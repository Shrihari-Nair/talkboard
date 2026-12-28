"""The language model, behind a small interface so that tests can use a scripted one."""

import os
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Protocol

DEFAULT_MODEL = "gemini-4-hydrogen"


@dataclass
class ToolCall:
    id: str
    name: str
    args: dict


@dataclass
class ToolResult:
    call: ToolCall
    result: dict


class Chat(Protocol):
    def send(self, message: str | list[ToolResult]) -> AsyncIterator[str | ToolCall]:
        """Sends text or tool results. Yields pieces of text and tool calls as they arrive."""


class LLMClient(Protocol):
    def chat(self, system: str, tools: list[dict], earlier: list[tuple[str, str]]) -> Chat:
        """tools: name, description and parameters (JSON Schema). earlier: ("user" or "assistant", text)."""


def model_name() -> str:
    return (os.getenv("STUDIO_MODEL") or "").strip() or DEFAULT_MODEL


class GeminiClient:
    def __init__(self, api_key: str):
        from google import genai

        self.client = genai.Client(api_key=api_key, vertexai=False, http_options={"timeout": 120_000})

    def chat(self, system, tools, earlier):
        return GeminiChat(self.client, system, tools, earlier)


class GeminiChat:
    def __init__(self, client, system, tools, earlier):
        from google.genai import types

        self.types, self.client = types, client
        functions = [types.FunctionDeclaration(name=t["name"], description=t["description"], parameters_json_schema=t["parameters"]) for t in tools]
        self.config = types.GenerateContentConfig(
            system_instruction=system,
            tools=[types.Tool(function_declarations=functions)],
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        )
        self.contents = [types.Content(role="user" if who == "user" else "model", parts=[types.Part(text=text)]) for who, text in earlier]

    async def send(self, message):
        types = self.types
        if isinstance(message, str):
            parts = [types.Part(text=message)]
        else:
            parts = [types.Part(function_response=types.FunctionResponse(id=r.call.id, name=r.call.name, response=r.result)) for r in message]
        self.contents.append(types.Content(role="user", parts=parts))
        answer = []  # kept as received: the model wants its own parts back, with their signatures
        async for chunk in await self.client.aio.models.generate_content_stream(model=model_name(), contents=self.contents, config=self.config):
            content = chunk.candidates[0].content if chunk.candidates else None
            for part in (content and content.parts) or []:
                answer.append(part)
                if call := part.function_call:
                    call.id = call.id or f"call-{len(self.contents)}-{len(answer)}"
                    yield ToolCall(call.id, call.name, dict(call.args or {}))
                elif part.text and not part.thought:
                    yield part.text
        if answer:
            self.contents.append(types.Content(role="model", parts=answer))
