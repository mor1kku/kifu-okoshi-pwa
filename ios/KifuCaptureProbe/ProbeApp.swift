import SwiftUI

@main
struct ProbeApp: App {
    @StateObject private var session = CaptureSession()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            ProbeView(session: session)
                .onChange(of: scenePhase) { _, phase in
                    if phase == .background { session.setBackground(true) }
                    if phase == .active { session.setBackground(false) }
                }
        }
    }
}

struct ProbeView: View {
    @ObservedObject var session: CaptureSession
    @State private var showingShare = false
    @State private var confirmReplace = false
    private let ink = Color(red: 0.12, green: 0.25, blue: 0.21)
    private let paper = Color(red: 0.96, green: 0.95, blue: 0.91)

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 26) {
                VStack(alignment: .leading, spacing: 10) {
                    Text("棋譜おこし / iPhone 試作 0.2.0")
                        .font(.caption.weight(.semibold)).tracking(1)
                    Text("観る、その間に。")
                        .font(.system(.largeTitle, design: .serif, weight: .semibold))
                    Text("ライブ棋譜 · 平手の一局")
                        .font(.title3.weight(.medium))
                    Text("YouTubeなどで大きく映る、固定の2D盤が対象です。実物の盤や途中局面には対応していません。")
                        .fixedSize(horizontal: false, vertical: true)
                }
                Divider()
                VStack(alignment: .leading, spacing: 16) {
                    instruction("01", "動画を初手の前で一時停止。再生中に盤の位置や画面の向きが変わらないようにします。")
                    instruction("02", "ここで画面全体の共有を開始。動画に戻って初期配置を2秒ほど映し、再生します。")
                    instruction("03", "一局が終わったらここに戻り「終了して確認」。指し手を確認してKIFを保存します。")
                }
                VStack(alignment: .leading, spacing: 12) {
                    Label(session.status, systemImage: session.capturing ? "record.circle" : "circle.dotted")
                        .font(.headline).accessibilityIdentifier("captureStatus")
                    if session.busy {
                        Button("終了して確認") { Task { await session.stop() } }
                            .buttonStyle(.borderedProminent).controlSize(.large)
                            .accessibilityIdentifier("stopCapture")
                    } else {
                        Picker("盤の下側", selection: $session.orientation) {
                            Text("自動").tag("auto")
                            Text("先手が下").tag("sente")
                            Text("後手が下").tag("gote")
                        }.pickerStyle(.segmented)
                        Button("画面共有を開始") {
                            if session.report?.live?.moves.isEmpty == false { confirmReplace = true }
                            else { session.presentPicker() }
                        }
                            .confirmationDialog("前回の棋譜が置き換わります。先にKIFを保存してください。", isPresented: $confirmReplace, titleVisibility: .visible) {
                                Button("新しい一局を始める", role: .destructive) { session.presentPicker() }
                                Button("戻る", role: .cancel) {}
                            }
                            .buttonStyle(.borderedProminent).controlSize(.large)
                            .accessibilityIdentifier("startCapture")
                    }
                    Text("共有中は通知を含む画面全体が届きます。最長1時間。保存するのは指し手と診断のみです。動画側の制限などで盤が映らない場合は読み取れません。")
                        .font(.footnote).foregroundStyle(.secondary)
                    Text(session.profile.detail).font(.footnote)
                    if let error = session.errorMessage {
                        Text(error).foregroundStyle(.red).textSelection(.enabled)
                    }
                }
                .padding(20).frame(maxWidth: .infinity, alignment: .leading)
                .background(.white.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
                if let report = session.report {
                    if let live = report.live {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("推定棋譜　\(live.moves.count) 手").font(.title2.weight(.semibold))
                            Text(live.status).font(.callout)
                            if live.boardFound {
                                Text((live.orientation == "auto" ? "先後を判定中" : live.orientation == "sente" ? "先手が下" : "後手が下") + "　保留した映像 \(live.skipped) 枚").font(.footnote)
                            }
                            if !live.moves.isEmpty {
                                Text("印のある手や末尾の抜けを映像と照合してください。").font(.footnote)
                                if !session.busy, let url = session.kifURL {
                                    ShareLink(item: url) { Label("KIFを保存・共有", systemImage: "square.and.arrow.up") }
                                        .buttonStyle(.borderedProminent).controlSize(.large)
                                }
                                ForEach(live.moves.indices, id: \.self) { index in
                                    let move = live.moves[index]
                                    HStack {
                                        Text(String(index + 1)).monospacedDigit().foregroundStyle(.secondary)
                                        Text((index.isMultiple(of: 2) ? "▲ " : "△ ") + move.label)
                                        Spacer()
                                        if move.review { Image(systemName: "exclamationmark.circle").foregroundStyle(.orange).accessibilityLabel("要確認") }
                                        Text(String(format: "%d:%02d", Int(move.time) / 60, Int(move.time) % 60)).monospacedDigit()
                                    }
                                }
                            }
                        }
                    }
                    DisclosureGroup("画面共有の診断") {
                        Text(report.text).font(.callout).textSelection(.enabled)
                            .accessibilityIdentifier("captureReport")
                        if !session.busy {
                            Button {
                                session.prepareShare()
                                showingShare = session.sharedJSON != nil
                            } label: { Label("診断を共有", systemImage: "square.and.arrow.up") }
                                .buttonStyle(.borderedProminent).controlSize(.large)
                            Button("診断文をコピー") { UIPasteboard.general.string = report.text }
                                .buttonStyle(.bordered)
                        }
                    }
                }
                Divider()
                Text("映像が届かない場合は、共有を停止し、手元の録画をWeb版で解析してください。診断の共有には棋譜を含みません。")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            .padding(24).frame(maxWidth: 620)
        }
        .background(paper).foregroundStyle(ink).tint(ink)
        .preferredColorScheme(.light)
        .sheet(isPresented: $showingShare) {
            if let text = session.sharedJSON { DiagnosticShare(text: text) }
        }
        .task {
            while !Task.isCancelled {
                session.refresh()
                do { try await Task.sleep(for: .seconds(1)) }
                catch { return }
            }
        }
    }

    private func instruction(_ number: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 16) {
            Text(number).font(.system(.body, design: .serif)).foregroundStyle(.secondary)
            Text(text).fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct DiagnosticShare: UIViewControllerRepresentable {
    let text: String
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [text], applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
