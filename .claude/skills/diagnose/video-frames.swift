import AVFoundation
import AppKit
let url = URL(fileURLWithPath: CommandLine.arguments[1])
// One PNG per second of a video, for measured numbers only (see SKILL.md: never Read frames of a video that shows pages).
let out = CommandLine.arguments[2]
let asset = AVURLAsset(url: url)
let dur = CMTimeGetSeconds(asset.duration)
print("duration", dur)
if let t = asset.tracks(withMediaType: .video).first { print("size", t.naturalSize, "fps", t.nominalFrameRate, "transform", t.preferredTransform) }
let gen = AVAssetImageGenerator(asset: asset)
gen.appliesPreferredTrackTransform = true
gen.requestedTimeToleranceBefore = .zero
gen.requestedTimeToleranceAfter = .zero
gen.maximumSize = CGSize(width: 1200, height: 1200)
var s = 0.0
var i = 0
while s < dur {
  if let img = try? gen.copyCGImage(at: CMTime(seconds: s, preferredTimescale: 600), actualTime: nil) {
    let rep = NSBitmapImageRep(cgImage: img)
    let data = rep.representation(using: .png, properties: [:])!
    try! data.write(to: URL(fileURLWithPath: String(format: "%@/f%03d.png", out, i)))
  }
  s += 1.0; i += 1
}
