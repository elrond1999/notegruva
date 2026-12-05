// How much the S3 bucket holds, per kind of blob and per month it was written.
// Lists keys and sizes only; never downloads a page. Run from the repo root:
//   npx tsx --env-file=apps/web/.env.local apps/web/scripts/s3-usage.mts

import { S3Client, paginateListObjectsV2 } from "@aws-sdk/client-s3"

const bucket = process.env.S3_BUCKET ?? "notegruva"
const client = new S3Client({ region: process.env.S3_REGION ?? "eu-west-1" })
const totals = new Map<string, { bytes: number; objects: number }>()

function add(key: string, bytes: number): void {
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
  console.log(`${key.padEnd(28)} ${(t.bytes / 1e9).toFixed(2).padStart(8)} GB ${String(t.objects).padStart(8)} objects`)
}
