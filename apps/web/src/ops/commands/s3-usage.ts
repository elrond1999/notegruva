/**
 * How much the S3 bucket holds, per kind of blob and per month it was written.
 * Lists keys and sizes only; never downloads a page.
 */
import { S3Client, paginateListObjectsV2 } from "@aws-sdk/client-s3"
import { defineOpsCommand } from "@/ops/define"

export const s3Usage = defineOpsCommand({
  name: "s3-usage",
  description: "how much the S3 bucket holds, per prefix and kind of blob, and per month written",
  mutates: false,
  async run({ log }) {
    const bucket = process.env.S3_BUCKET ?? "notegruva"
    const client = new S3Client({ region: process.env.S3_REGION ?? "eu-west-1" })
    const totals = new Map<string, { bytes: number; objects: number }>()
    const add = (key: string, bytes: number) => {
      const t = totals.get(key) ?? { bytes: 0, objects: 0 }
      t.bytes += bytes
      t.objects += 1
      totals.set(key, t)
    }
    for await (const page of paginateListObjectsV2({ client }, { Bucket: bucket })) {
      for (const o of page.Contents ?? []) {
        const parts = (o.Key ?? "").split("/")
        const bytes = o.Size ?? 0
        add("total", bytes)
        add(parts.length > 2 ? parts.slice(0, 2).join("/") : "(top level)", bytes)
        if (o.LastModified) add(`month ${o.LastModified.toISOString().slice(0, 7)}`, bytes)
      }
    }
    for (const [key, t] of [...totals].sort((a, b) => b[1].bytes - a[1].bytes)) {
      log(`${key.padEnd(28)} ${(t.bytes / 1e9).toFixed(2).padStart(8)} GB ${String(t.objects).padStart(8)} objects`)
    }
  },
})
