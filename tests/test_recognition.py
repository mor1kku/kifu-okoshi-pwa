import cv2
import json
import numpy as np
import pytest
import shogi
from pathlib import Path
from backend.records import replayMoves
from backend.recognition import FrameRecognizer, GenericAdapter, WarsAdapter, MoveTracker, analyzeVideo, extractCells


def renderBoard(board):
    image = np.full((438, 396, 3), 225, dtype=np.uint8)
    for square in range(81):
        row, column = divmod(square, 9)
        x, y = round((column + .5) * 44), round((row + .5) * 438 / 9)
        piece = board.piece_at(square)
        if piece:
            cell = np.full((42, 38, 3), 225, dtype=np.uint8)
            symbol = shogi.PIECE_SYMBOLS[piece.piece_type].replace('+', '').upper()
            cv2.putText(cell, symbol, (10, 28), cv2.FONT_HERSHEY_SIMPLEX, .6, (20, 20, 20), 2, cv2.LINE_AA)
            if piece.color == shogi.WHITE:
                cell = cv2.rotate(cell, cv2.ROTATE_180)
            image[round(y - 21):round(y + 21), x - 19:x + 19] = cell
    return image


def makeVideo(path, holdFrames, rotated=False, fps=30):
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*'mp4v'), fps, (396, 438))
    assert writer.isOpened()
    moves = ['7g7f', '3c3d', '2g2f', '8c8d', '2f2e', '8d8e']
    board = shogi.Board()
    for usi in [None] + moves:
        if usi:
            board.push_usi(usi)
        frame = renderBoard(board)
        if rotated:
            frame = cv2.rotate(frame, cv2.ROTATE_180)
        for _ in range(holdFrames):
            writer.write(frame)
    writer.release()
    return moves


@pytest.mark.parametrize('holdFrames,orientation,profile', [(4, 'sente', 'generic'), (30, 'sente', 'generic'), (8, 'gote', 'generic'), (4, 'sente', 'wars'), (30, 'gote', 'wars')])
def testVariableSpeedAndOrientation(tmp_path, holdFrames, orientation, profile):
    path = tmp_path / 'game.mp4'
    expected = makeVideo(path, holdFrames, orientation == 'gote')
    result = analyzeVideo(path, {'startTime': 0, 'endTime': None, 'sampleFps': 30,
                                'profile': profile, 'orientation': orientation,
                                'board': {'x': 0, 'y': 0, 'width': 1, 'height': 1}})
    assert [move['usi'] for move in result['moves']] == expected
    if profile == 'generic':
        assert all(move['review'] for move in result['moves'])


@pytest.mark.parametrize('rotated', [False, True])
def testGenericReadsMovesFasterThanSamplingInterval(tmp_path, rotated):
    path = tmp_path / 'fast.mp4'
    expected = makeVideo(path, 2, rotated, fps=60)
    result = analyzeVideo(path, {'startTime': 0, 'sampleFps': 12, 'profile': 'generic',
                                'orientation': 'gote' if rotated else 'sente',
                                'board': {'x': 0, 'y': 0, 'width': 1, 'height': 1}})
    assert [row['usi'] for row in result['moves']] == expected


def testCancellationKeepsPartialResult(tmp_path):
    path = tmp_path / 'game.mp4'
    makeVideo(path, 10)
    result = analyzeVideo(path, {'startTime': 0, 'sampleFps': 12, 'profile': 'generic',
                                'orientation': 'sente', 'board': {'x': 0, 'y': 0, 'width': 1, 'height': 1}},
                          isCancelled=lambda: True)
    assert result['cancelled']
    assert result['moves'] == []


def testBlankStartingFrameIsRejected():
    adapter = GenericAdapter()
    image = np.full((438, 396, 3), 225, dtype=np.uint8)
    features = adapter.features(extractCells(image, {'x': 0, 'y': 0, 'width': 1, 'height': 1}))
    with pytest.raises(ValueError):
        MoveTracker(adapter, features)


@pytest.mark.parametrize('profile', ['generic', 'wars'])
def testInconsistentInitialGlyphsRejectMisalignedBoard(profile):
    adapter = GenericAdapter() if profile == 'generic' else WarsAdapter()
    observation = adapter.features(extractCells(renderBoard(shogi.Board()), {'x': 0, 'y': 0, 'width': 1, 'height': 1}))
    # 枠のずれで同じ駒字が各マスへ異なる形ではみ出した状態を再現する。
    rng = np.random.default_rng(27)
    for square in list(range(18, 27)) + list(range(54, 63)):
        observation['glyph'][square] = (rng.random((24, 16)) > .5).astype(np.float32)
    with pytest.raises(ValueError, match='盤の9×9マス'):
        MoveTracker(adapter, observation)


@pytest.mark.parametrize('profile', ['generic', 'wars'])
def testStartingAfterFirstMoveIsRejected(profile):
    board = shogi.Board()
    board.push_usi('7g7f')
    with pytest.raises(ValueError, match='1手目が動く前'):
        FrameRecognizer({'startTime': 0, 'profile': profile, 'orientation': 'sente',
                         'board': {'x': 0, 'y': 0, 'width': 1, 'height': 1}}, renderBoard(board))


@pytest.mark.parametrize('resume', [False, True])
def testWrongFirstMoverReportsOrientation(resume):
    board = shogi.Board()
    core = FrameRecognizer({'startTime': 0, 'profile': 'wars', 'orientation': 'sente',
                            'board': {'x': 0, 'y': 0, 'width': 1, 'height': 1}}, renderBoard(board))
    board.turn = shogi.WHITE
    board.push_usi('3c3d')
    core.feed(renderBoard(board), .1)
    assert core.tracker.firstMoverMismatch == 1
    if resume:
        core = FrameRecognizer.restore(json.loads(json.dumps(core.checkpoint())))
    with pytest.raises(ValueError, match='画面の下側'):
        core.feed(renderBoard(board), .2)
    assert core.result()['moves'] == []


def testBriefOppositeSideAnimationDoesNotRejectOrientation():
    board = shogi.Board()
    core = FrameRecognizer({'startTime': 0, 'profile': 'wars', 'orientation': 'sente',
                            'board': {'x': 0, 'y': 0, 'width': 1, 'height': 1}}, renderBoard(board))
    board.turn = shogi.WHITE
    board.push_usi('3c3d')
    core.feed(renderBoard(board), .1)
    board = shogi.Board()
    core.feed(renderBoard(board), .2)
    assert core.tracker.firstMoverMismatch == 0
    board.push_usi('7g7f')
    core.feed(renderBoard(board), .3)
    core.feed(renderBoard(board), .4)
    assert [row['usi'] for row in core.result()['moves']] == ['7g7f']


def testFirstMoverIsCheckedWhileDestinationIsFlashing():
    board = shogi.Board()
    core = FrameRecognizer({'startTime': 0, 'profile': 'wars', 'orientation': 'sente',
                            'board': {'x': 0, 'y': 0, 'width': 1, 'height': 1}}, renderBoard(board))
    board.remove_piece_at(shogi.SQUARE_NAMES.index('3c'))
    core.feed(renderBoard(board), .1)
    with pytest.raises(ValueError, match='画面の下側'):
        core.feed(renderBoard(board), .2)


def testDifferentFadingPawnsDoNotConfirmAWrongFirstMover():
    board = shogi.Board()
    core = FrameRecognizer({'startTime': 0, 'profile': 'wars', 'orientation': 'sente',
                            'board': {'x': 0, 'y': 0, 'width': 1, 'height': 1}}, renderBoard(board))
    for time, square in [(.1, '3c'), (.2, '7c')]:
        frameBoard = shogi.Board()
        frameBoard.remove_piece_at(shogi.SQUARE_NAMES.index(square))
        core.feed(renderBoard(frameBoard), time)
        core = FrameRecognizer.restore(json.loads(json.dumps(core.checkpoint())))
    assert core.tracker.firstMoverMismatch == 1
    core.feed(renderBoard(board), .3)
    assert core.tracker.firstMoverMismatch == 0


def testCostsDoNotMutateFeatures():
    adapter = GenericAdapter()
    features = adapter.features(extractCells(renderBoard(shogi.Board()), {'x': 0, 'y': 0, 'width': 1, 'height': 1}))
    tracker = MoveTracker(adapter, features)
    before = {key: value.copy() for key, value in features.items()}
    adapter.costs(features, tracker.templates)
    for key in before:
        np.testing.assert_array_equal(before[key], features[key])


def testWarsWoodBackgroundIsEmpty():
    cells = np.full((81, 42, 38, 3), (85, 155, 240), dtype=np.uint8)
    cells[:, ::3, :, :] = (60, 130, 210)
    assert WarsAdapter().features(cells)['glyph'].max() == 0


@pytest.mark.skipif(not (Path(__file__).parent / 'fixtures' / 'wars-silver-drop.npz').exists(), reason='実動画由来の非公開fixtureが必要です')
def testWarsSilverDropWithRookStillAtSource():
    # 実動画の初期駒字と最終フレームの文字マスク。盤外の情報は含まない。
    with np.load(Path(__file__).parent / 'fixtures' / 'wars-silver-drop.npz') as fixture:
        adapter = WarsAdapter()
        tracker = MoveTracker(adapter, adapter.observation(fixture['initial']))
        tracker.board = shogi.Board(str(fixture['sfen']))
        tracker.refreshMoves()
        for time in [224, 224.1, 224.2]:
            tracker.observe(adapter.observation(fixture['final']), time)
    assert [row['usi'] for row in tracker.moves] == ['S*2g']


def testWarsTransientMoveDoesNotBecomeARecord():
    adapter = WarsAdapter()
    box = {'x': 0, 'y': 0, 'width': 1, 'height': 1}
    board = shogi.Board()
    tracker = MoveTracker(adapter, adapter.features(extractCells(renderBoard(board), box)))
    board.push_usi('7g7f')
    tracker.observe(adapter.features(extractCells(renderBoard(board), box)), .1)
    assert tracker.moves == []
    tracker.observe(adapter.features(extractCells(renderBoard(shogi.Board()), box)), .2)
    assert tracker.moves == []


@pytest.mark.parametrize('fps,holdFrames,sampleFps', [(60, 2, 12), (60, 1, 12), (120, 2, 12), (30, 2, 6)])
def testFastVideoKeepsBriefPositions(tmp_path, fps, holdFrames, sampleFps):
    path = tmp_path / 'fast.mp4'
    expected = makeVideo(path, holdFrames, fps=fps)
    result = analyzeVideo(path, {'startTime': 0, 'endTime': None, 'sampleFps': sampleFps,
                                'profile': 'wars', 'orientation': 'sente',
                                'board': {'x': 0, 'y': 0, 'width': 1, 'height': 1}})
    # 最後の局面は二回確認できる動画で全手を、1フレーム版は最後の未確定手までを確認する。
    assert [row['usi'] for row in result['moves']] == (expected if holdFrames >= 2 else expected[:-1])


def testOneFramePositionsAfterThirdMoveDoNotLeaveTrackerBehind():
    board = shogi.Board()
    core = FrameRecognizer({'startTime': 0, 'sampleFps': 12, 'profile': 'wars', 'orientation': 'sente',
                            'board': {'x': 0, 'y': 0, 'width': 1, 'height': 1}}, renderBoard(board))
    moves = ['7g7f', '3c3d', '2g2f', '8c8d', '2f2e', '8d8e']
    time = 0
    for index, usi in enumerate(moves):
        board.push_usi(usi)
        for _ in range(3 if index < 3 or index == len(moves) - 1 else 1):
            time += 1 / 60
            core.feed(renderBoard(board), time)
    assert [row['usi'] for row in core.result()['moves']] == moves
    assert not core.result()['recognitionIncomplete']


def testMissingPositionsAreReportedInsteadOfInventingMoves():
    board = shogi.Board()
    core = FrameRecognizer({'startTime': 0, 'sampleFps': 12, 'profile': 'wars', 'orientation': 'sente',
                            'board': {'x': 0, 'y': 0, 'width': 1, 'height': 1}}, renderBoard(board))
    moves = ['7g7f', '3c3d', '2g2f', '8c8d', '2f2e', '8d8e']
    time = 0
    for index, usi in enumerate(moves):
        board.push_usi(usi)
        if index in (3, 4):
            continue
        for _ in range(6):
            time += .1
            core.feed(renderBoard(board), time)
    assert [row['usi'] for row in core.result()['moves']] == moves[:3]
    assert core.result()['recognitionIncomplete']
    assert FrameRecognizer.restore(core.checkpoint()).result()['recognitionIncomplete']
    # 終了画面で盤が隠れても、その前に判明した読み取り不足を消さない。
    core.feed(np.full((438, 396, 3), 225, dtype=np.uint8), time + .1)
    assert core.result()['recognitionIncomplete']


@pytest.mark.parametrize('missingMoves', [True, False])
def testLargePositionGapWarnsButBlankEndingDoesNot(missingMoves):
    board = shogi.Board()
    core = FrameRecognizer({'startTime': 0, 'sampleFps': 12, 'profile': 'wars', 'orientation': 'sente',
                            'board': {'x': 0, 'y': 0, 'width': 1, 'height': 1}}, renderBoard(board))
    prefix = ['7g7f', '3c3d']
    for index, usi in enumerate(prefix):
        board.push_usi(usi)
        core.feed(renderBoard(board), index + .1)
        core.feed(renderBoard(board), index + .2)
    matched = renderBoard(board)
    for usi in '2g2f 8c8d 1g1f 1c1d 3g3f 2c2d 4g4f 4c4d 5g5f 5c5d 6g6f 6c6d 8g8f 7c7d 9g9f 9c9d'.split():
        board.push_usi(usi)
    frame = renderBoard(board) if missingMoves else np.full((438, 396, 3), 225, dtype=np.uint8)
    for time in [20, 21]:
        core.feed(frame, time)
    assert not core.result()['recognitionIncomplete']
    core = FrameRecognizer.restore(core.checkpoint())
    core.feed(frame, 22)
    assert [row['usi'] for row in core.result()['moves']] == prefix
    assert core.result()['recognitionIncomplete'] == missingMoves
    core.feed(matched, 23)
    assert not core.result()['recognitionIncomplete']


def dropPosition():
    board = shogi.Board()
    core = FrameRecognizer({'startTime': 0, 'sampleFps': 12, 'profile': 'wars', 'orientation': 'sente',
                            'board': {'x': 0, 'y': 0, 'width': 1, 'height': 1}}, renderBoard(board))
    prefix = ['7g7f', '3c3d', '8h2b', '3a2b']
    for usi in prefix:
        board.push_usi(usi)
    core.tracker.board = shogi.Board(board.sfen())
    core.tracker.moves = replayMoves(prefix)
    core.tracker.refreshMoves()
    return core, board, prefix


@pytest.mark.parametrize('resume', [False, True])
def testBriefDropAndReplyAreNotCollapsedIntoAnotherDrop(resume):
    core, board, prefix = dropPosition()
    moves = ['B*5e', '4c4d', '5e4f']
    time = 0
    for index, usi in enumerate(moves):
        board.push_usi(usi)
        for _ in range(6 if index == 2 else 1):
            time += 1 / 60
            core.feed(renderBoard(board), time)
            if resume:
                core = FrameRecognizer.restore(json.loads(json.dumps(core.checkpoint())))
    assert [row['usi'] for row in core.result()['moves']] == prefix + moves
    assert core.result()['moves'][len(prefix)]['review']
    assert not core.result()['recognitionIncomplete']


def testTwoFrameDropAnimationIsNotSavedAsAMove():
    core, board, prefix = dropPosition()
    original = renderBoard(board)
    board.push_usi('B*5e')
    core.feed(renderBoard(board), .1)
    board.push_usi('4c4d')
    core.feed(renderBoard(board), .2)
    assert core.tracker.provisionalDrop is not None
    assert [row['usi'] for row in core.result()['moves']] == prefix
    assert core.result()['recognitionIncomplete']
    core = FrameRecognizer.restore(core.checkpoint())
    core.feed(original, .3)
    assert [row['usi'] for row in core.result()['moves']] == prefix
    assert core.tracker.provisionalDrop is None


def testDropWithoutUniqueReplyStillNeedsThreeFrames():
    core, board, prefix = dropPosition()
    board.push_usi('B*5e')
    core.feed(renderBoard(board), .1)
    core.feed(renderBoard(board), .2)
    assert [row['usi'] for row in core.result()['moves']] == prefix
    assert core.tracker.provisionalDrop is None
    core.feed(renderBoard(board), .3)
    assert [row['usi'] for row in core.result()['moves']] == prefix + ['B*5e']


@pytest.mark.parametrize('resume', [False, True])
def testRealDropRecoversAfterAnAnimatedReply(resume):
    core, board, prefix = dropPosition()
    board.push_usi('B*5e')
    actualDrop = renderBoard(board)
    core.feed(actualDrop, .1)
    board.push_usi('4c4d')
    core.feed(renderBoard(board), .2)
    assert core.tracker.provisionalDrop is not None
    if resume:
        core = FrameRecognizer.restore(json.loads(json.dumps(core.checkpoint())))
    board.pop()
    core.feed(actualDrop, .3)
    assert core.tracker.provisionalDrop is None
    assert [row['usi'] for row in core.result()['moves']] == prefix + ['B*5e']
    board.push_usi('5c5d')
    for time in [.4, .5, .6]:
        core.feed(renderBoard(board), time)
    assert [row['usi'] for row in core.result()['moves']] == prefix + ['B*5e', '5c5d']
    assert not core.result()['recognitionIncomplete']


@pytest.mark.skipif(not (Path(__file__).parent / 'fixtures' / 'wars-silver-drop.npz').exists(), reason='実動画由来の非公開fixtureが必要です')
def testWarsAnimationCannotCreateARookMove():
    with np.load(Path(__file__).parent / 'fixtures' / 'wars-silver-drop.npz') as fixture:
        adapter = WarsAdapter()
        tracker = MoveTracker(adapter, adapter.observation(fixture['initial']))
        tracker.board = shogi.Board(str(fixture['beforeFlightSfen']))
        tracker.refreshMoves()
        for time in [212, 212.1, 212.2]:
            tracker.observe(adapter.observation(fixture['inFlight']), time)
    assert tracker.moves == []
