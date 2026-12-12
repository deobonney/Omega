export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function ErrorFrom(response) {
  let message = "";
  try {
    const data = await response.json();
    message = data.error || "";
  } catch {}
  if (response.status === 413) message = "This message is too large to send. Try fewer or smaller images, or a shorter file.";
  if (!message) message = response.status >= 500 ? "The Beyond server ran into a problem." : `Request failed (${response.status}).`;
  return new ApiError(message, response.status);
}

export async function GetStatus(refresh = false) {
  const response = await fetch("/api/status" + (refresh ? "?refresh=1" : ""), { cache: "no-store" });
  if (!response.ok) throw await ErrorFrom(response);
  return response.json();
}

export async function GenerateTitle(prompt, reply) {
  const response = await fetch("/api/title", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, reply })
  });
  if (!response.ok) throw await ErrorFrom(response);
  return (await response.json()).title;
}

export async function StreamChat({ model, messages, signal, onEvent }) {
  let response;
  try {
    response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages }),
      signal
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new ApiError(navigator.onLine ? "Could not reach the Beyond server." : "You're offline. Check your connection and try again.", 0);
  }
  if (!response.ok) throw await ErrorFrom(response);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        for (const line of block.split("\n")) {
          if (!line.startsWith("data:")) continue;
          let event;
          try {
            event = JSON.parse(line.slice(5));
          } catch {
            continue;
          }
          if (event.t === "done") finished = true;
          onEvent(event);
        }
      }
    }
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new ApiError("The connection was interrupted before the response finished.", 0);
  }
  if (!finished) throw new ApiError("The response ended unexpectedly.", 0);
}
