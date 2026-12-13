"use client"

import dynamic from "next/dynamic"
import type Studio from "./Studio"

const Editor = dynamic(() => import("./Studio"), { ssr: false, loading: () => <p>Åpner Notestudio …</p> })

export default function Client(props: React.ComponentProps<typeof Studio>) {
  return <Editor {...props} />
}
