export async function readSSE(
  response: Response,
  onEvent: (data: Record<string, unknown>) => void,
) {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split("\n")
    buffer = lines.pop()!

    for (const line of lines) {
      if (line.startsWith("data: ")) {
        const json = JSON.parse(line.slice(6)) as Record<string, unknown>
        onEvent(json)
      }
    }
  }
}

export interface XhrUploadResult {
  ok: boolean
  status: number
  responseText: string
}

export interface XhrUploadHandlers {
  /** Fires as request bytes leave the browser. `loaded`/`total` are the full
   *  multipart body size (file + form fields), so derive a fraction, not a
   *  byte count for the file itself. */
  onUploadProgress?: (loaded: number, total: number) => void
  /** Parses `data: {…}` SSE lines from the streaming response as they arrive.
   *  Omit for plain JSON responses (read `responseText` after the promise). */
  onSSE?: (data: Record<string, unknown>) => void
}

/**
 * POST a FormData body with real upload-progress reporting. `fetch` can't
 * surface request-body progress, so this drops to XMLHttpRequest. It also
 * incrementally parses an SSE response body (for the PDF split stream) the same
 * way `readSSE` does, so the PDF and image paths share one transport.
 */
export function xhrUpload(
  url: string,
  body: FormData,
  handlers: XhrUploadHandlers = {},
): Promise<XhrUploadResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open("POST", url)

    if (handlers.onUploadProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) handlers.onUploadProgress!(e.loaded, e.total)
      }
      // The final tick sometimes arrives as `load` rather than a 100%
      // `progress`, so pin the bar to complete when the body is fully sent.
      xhr.upload.onload = () => handlers.onUploadProgress!(1, 1)
    }

    // Incrementally parse complete SSE lines out of the growing responseText.
    let parsedOffset = 0
    const drainSSE = () => {
      if (!handlers.onSSE) return
      const text = xhr.responseText
      const pending = text.slice(parsedOffset)
      const lastNewline = pending.lastIndexOf("\n")
      if (lastNewline === -1) return
      const ready = pending.slice(0, lastNewline)
      parsedOffset += lastNewline + 1
      for (const line of ready.split("\n")) {
        if (line.startsWith("data: ")) {
          try {
            handlers.onSSE!(JSON.parse(line.slice(6)) as Record<string, unknown>)
          } catch {
            // Ignore partial/garbled lines; the next drain re-reads from offset.
          }
        }
      }
    }

    xhr.onprogress = drainSSE
    xhr.onload = () => {
      drainSSE()
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300,
        status: xhr.status,
        responseText: xhr.responseText,
      })
    }
    xhr.onerror = () => reject(new Error("Nettverksfeil under opplasting"))
    xhr.onabort = () => reject(new Error("Opplasting avbrutt"))

    xhr.send(body)
  })
}
