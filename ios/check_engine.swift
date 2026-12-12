import Foundation
import JavaScriptCore

// iOSと同じJavaScriptCoreで、同梱スクリプトの読み込みと黒画面の判定を検査。
let context = JSContext()!
context.evaluateScript(try String(contentsOfFile: "ios/KifuCaptureProbe/LiveEngine.js", encoding: .utf8))
let engine = context.objectForKeyedSubscript("KifuLive")!
engine.forProperty("start")!.call(withArguments: ["auto"])
let data = Data(repeating: 0, count: 360 * 540)
let value = engine.forProperty("feed")!.call(withArguments: [data.base64EncodedString(), 360, 540, 1.0])
guard context.exception == nil, let json = value?.toString(), json.contains("\"boardFound\":false") else {
    fatalError(context.exception?.toString() ?? "画像処理に失敗")
}
print("LiveEngine OK")
