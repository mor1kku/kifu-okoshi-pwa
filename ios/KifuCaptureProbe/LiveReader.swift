import CoreImage
import CoreMedia
import Foundation
import JavaScriptCore
import ImageIO
@preconcurrency import ScreenCaptureKit

struct LiveMove: Codable {
    let usi: String
    let label: String
    let time: Double
    let review: Bool
}

struct LiveState: Codable {
    var status = "別アプリの初期配置を待っています"
    var orientation = "auto"
    var boardFound = false
    var skipped = 0
    var moves: [LiveMove] = []

    var kif: String {
        var lines = ["# KIF形式", "手合割：平手", "* 画面から推定した指し手です。終局理由・消費時間は未確認です。", "手数----指手---------消費時間--"]
        for (index, move) in moves.enumerated() {
            lines.append(String(format: "%4d ", index + 1) + move.label)
            if move.review { lines.append("* 要確認") }
        }
        return lines.joined(separator: "\r\n") + "\r\n"
    }
}

private struct LiveResult: Decodable {
    let status: String
    let orientation: String
    let boardFound: Bool
    let skipped: Int
    let moves: [LiveMove]
}

enum LiveFailure: LocalizedError {
    case invalid(String)
    var errorDescription: String? {
        switch self { case .invalid(let message): return message }
    }
}

// 専用キュー上でのみ初期化・実行。JSは同梱したものだけを読み込む。
final class LiveReader {
    private let context: JSContext
    private let feed: JSValue
    // 別アプリの表示中もGPUコマンドの実行に依存しない。
    private let renderer = CIContext(options: [.cacheIntermediates: false, .useSoftwareRenderer: true])
    private let gray = CGColorSpaceCreateDeviceGray()
    private var lastFrame = -1.0
    private let decoder = JSONDecoder()

    init(side: String) throws {
        guard let url = Bundle.main.url(forResource: "LiveEngine", withExtension: "js"),
              let context = JSContext() else { throw LiveFailure.invalid("認識エンジンを開けません。") }
        self.context = context
        context.evaluateScript(try String(contentsOf: url, encoding: .utf8))
        guard context.exception == nil, let engine = context.objectForKeyedSubscript("KifuLive"),
              let start = engine.forProperty("start"), let feed = engine.forProperty("feed"),
              !feed.isUndefined else { throw LiveFailure.invalid(context.exception?.toString() ?? "認識エンジンが無効です。") }
        self.feed = feed
        start.call(withArguments: [side])
        if let error = context.exception { throw LiveFailure.invalid(error.toString()) }
    }

    func read(_ image: CVPixelBuffer, sample: CMSampleBuffer, time: Double, state: inout LiveState) throws {
        guard time - lastFrame >= (state.boardFound ? 0.029 : 0.22) else { return }
        lastFrame = time
        var source = CIImage(cvPixelBuffer: image)
        if let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
           let raw = attachments.first?[.videoOrientation] as? NSNumber,
           let orientation = CGImagePropertyOrientation(rawValue: raw.uint32Value) {
            source = source.oriented(orientation)
        }
        let bounds = source.extent
        guard bounds.width > 0, bounds.height > 0 else { return }
        let scale = min(1, 1080 / max(bounds.width, bounds.height))
        let w = Int(bounds.width * scale), h = Int(bounds.height * scale)
        guard w > 0, h > 0 else { return }
        let frame = source.transformed(by: CGAffineTransform(translationX: -bounds.minX, y: -bounds.minY))
            .transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        var pixels = Data(count: w*h)
        pixels.withUnsafeMutableBytes { (raw: UnsafeMutableRawBufferPointer) in
            renderer.render(frame, toBitmap: raw.baseAddress!, rowBytes: w,
                            bounds: CGRect(x: 0, y: 0, width: w, height: h), format: .L8, colorSpace: gray)
        }
        let output = feed.call(withArguments: [pixels.base64EncodedString(), w, h, time])
        guard context.exception == nil, let json = output?.toString() else {
            throw LiveFailure.invalid(context.exception?.toString() ?? "指し手を読み取れません。")
        }
        let result = try decoder.decode(LiveResult.self, from: Data(json.utf8))
        state.status = result.status
        state.orientation = result.orientation
        state.boardFound = result.boardFound
        state.skipped = result.skipped
        state.moves.append(contentsOf: result.moves)
    }
}
