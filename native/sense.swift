// Holodeck's perception helper. Reads framed requests on stdin, writes one JSON line per request.
// Header: kind (1 byte + 3 padding), a, b, length as little-endian UInt32.
//   'F' a = width, b = height, body = RGBA8 pixels  -> face and hand landmarks
//   'S' body = WAV file                             -> transcript
import AVFoundation
import CoreGraphics
import Foundation
import Speech
import Vision

let out = FileHandle.standardOutput
func reply(_ o: [String: Any]) {
  var d = (try? JSONSerialization.data(withJSONObject: o)) ?? Data("{\"error\":\"encoding failed\"}".utf8)
  d.append(10); out.write(d)
}
func readExactly(_ n: Int) -> Data? {
  var d = Data(capacity: n)
  while d.count < n {
    guard let c = try? FileHandle.standardInput.read(upToCount: n - d.count), !c.isEmpty else { return nil }
    d.append(c)
  }
  return d
}
func r3(_ x: Double) -> Double { (x * 100000).rounded() / 100000 }

// Image coordinates are normalised with the origin at the top left.
func centre(_ r: VNFaceLandmarkRegion2D?, _ box: CGRect) -> [Double]? {
  guard let r, r.pointCount > 0 else { return nil }
  var x = 0.0, y = 0.0
  for p in r.normalizedPoints { x += Double(p.x); y += Double(p.y) }
  let n = Double(r.pointCount)
  return [r3(Double(box.minX) + x / n * Double(box.width)), r3(1 - (Double(box.minY) + y / n * Double(box.height)))]
}

let faceRequest = VNDetectFaceLandmarksRequest()
let handRequest: VNDetectHumanHandPoseRequest = { let r = VNDetectHumanHandPoseRequest(); r.maximumHandCount = 2; return r }()
let joints: [(String, VNHumanHandPoseObservation.JointName)] = [
  ("wrist", .wrist), ("thumbTip", .thumbTip), ("thumbIP", .thumbIP), ("indexTip", .indexTip), ("indexMCP", .indexMCP),
  ("middleTip", .middleTip), ("middleMCP", .middleMCP), ("ringTip", .ringTip), ("ringMCP", .ringMCP), ("littleTip", .littleTip), ("littleMCP", .littleMCP),
]

func frame(_ w: Int, _ h: Int, _ body: Data) -> [String: Any] {
  let t0 = DispatchTime.now()
  guard body.count == w * h * 4, let p = CGDataProvider(data: body as CFData),
    let img = CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: p, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
  else { return ["error": "bad frame"] }
  do { try VNImageRequestHandler(cgImage: img, options: [:]).perform([faceRequest, handRequest]) } catch { return ["error": error.localizedDescription] }
  var o: [String: Any] = [:]
  if let f = (faceRequest.results ?? []).max(by: { $0.boundingBox.width < $1.boundingBox.width }), let m = f.landmarks {
    let b = f.boundingBox
    var face: [String: Any] = ["confidence": r3(Double(f.confidence)), "box": [r3(Double(b.minX)), r3(1 - Double(b.maxY)), r3(Double(b.width)), r3(Double(b.height))]]
    if let l = centre(m.leftEye, b), let r = centre(m.rightEye, b) { face["eyes"] = [l, r] }
    if let q = centre(m.outerLips, b) { face["mouth"] = q }
    if let y = f.yaw { face["yaw"] = r3(y.doubleValue) }
    if let q = f.pitch { face["pitch"] = r3(q.doubleValue) }
    if let q = f.roll { face["roll"] = r3(q.doubleValue) }
    o["face"] = face
  }
  o["hands"] = (handRequest.results ?? []).map { h -> [String: Any] in
    var pts: [String: [Double]] = [:]
    for (n, j) in joints { if let q = try? h.recognizedPoint(j), q.confidence > 0.25 { pts[n] = [r3(Double(q.location.x)), r3(1 - Double(q.location.y)), r3(Double(q.confidence))] } }
    return ["side": h.chirality == .left ? "left" : h.chirality == .right ? "right" : "unknown", "confidence": r3(Double(h.confidence)), "points": pts]
  }
  o["ms"] = r3(Double(DispatchTime.now().uptimeNanoseconds - t0.uptimeNanoseconds) / 1e6)
  return o
}

@available(macOS 26.0, *)
func transcribe(_ wav: Data) async throws -> String {
  let url = FileManager.default.temporaryDirectory.appendingPathComponent("holodeck-\(UUID().uuidString).wav")
  try wav.write(to: url)
  defer { try? FileManager.default.removeItem(at: url) }
  let locale = Locale(identifier: "en_US")
  guard await SpeechTranscriber.installedLocales.contains(where: { $0.identifier(.bcp47) == locale.identifier(.bcp47) }) else {
    throw NSError(domain: "holodeck", code: 1, userInfo: [NSLocalizedDescriptionKey: "The on-device English speech model is not installed. Turn on Dictation in System Settings to add it."])
  }
  let t = SpeechTranscriber(locale: locale, preset: .transcription)
  let analyzer = SpeechAnalyzer(modules: [t])
  let file = try AVAudioFile(forReading: url)
  async let text = t.results.reduce(into: "") { $0 += String($1.text.characters) }
  if let last = try await analyzer.analyzeSequence(from: file) { try await analyzer.finalizeAndFinish(through: last) } else { await analyzer.cancelAndFinishNow() }
  return try await text.trimmingCharacters(in: .whitespacesAndNewlines)
}

@main struct Sense {
  static func main() async {
    while let h = readExactly(16) {
      let u = { (i: Int) -> Int in Int(h[i]) | Int(h[i + 1]) << 8 | Int(h[i + 2]) << 16 | Int(h[i + 3]) << 24 }
      guard let body = readExactly(u(12)) else { break }
      if h[0] == 70 { autoreleasepool { reply(frame(u(4), u(8), body)) }; continue }
      let t0 = DispatchTime.now()
      if #available(macOS 26.0, *) {
        do { let s = try await transcribe(body); reply(["text": s, "ms": r3(Double(DispatchTime.now().uptimeNanoseconds - t0.uptimeNanoseconds) / 1e6)]) } catch { reply(["error": error.localizedDescription]) }
      } else { reply(["error": "Local transcription needs macOS 26. You can type instead."]) }
    }
  }
}
