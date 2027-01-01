export type Lang = 'ja' | 'en';
export type TextSize = 'normal' | 'large' | 'xlarge';
export type CameraZoom = 'close' | 'normal' | 'far';
export type TelemetryMetricKey = 'speed' | 'speedDelta' | 'glide' | 'power' | 'cadence' | 'hr';
export type TelemetryMetricsConfig = Record<TelemetryMetricKey, boolean>;
export type TrailColorMode = TelemetryMetricKey | 'solid';

export const TELEMETRY_METRIC_KEYS: readonly TelemetryMetricKey[] = [
  'speed',
  'speedDelta',
  'glide',
  'power',
  'cadence',
  'hr',
] as const;

export const TRAIL_COLOR_MODES: readonly TrailColorMode[] = [
  'speed',
  'speedDelta',
  'glide',
  'power',
  'cadence',
  'hr',
  'solid',
] as const;

export const DEFAULT_TELEMETRY_METRICS: TelemetryMetricsConfig = {
  speed: true,
  speedDelta: false,
  glide: false,
  power: true,
  cadence: true,
  hr: true,
};

export const TEXT_SIZE_ROOT_PX: Record<TextSize, number> = {
  normal: 16,
  large: 18.5,
  xlarge: 21,
};

export const CAMERA_ZOOM_FACTOR: Record<CameraZoom, number> = {
  close: 0.72,
  normal: 1.0,
  far: 1.45,
};

const LANG_KEY = 'pumpfoil_3d_lang_v2';
const SIZE_KEY = 'pumpfoil_3d_text_size';
const GUIDE_DISMISSED_KEY = 'pumpfoil_3d_guide_dismissed_v1';
const TELEMETRY_KEY = 'pumpfoil_3d_show_telemetry_v1';
const TELEMETRY_METRICS_KEY = 'pumpfoil_3d_telemetry_metrics_v2';
const TRAIL_COLOR_KEY = 'pumpfoil_3d_trail_color_v1';
const ACTIVE_GROUP_KEY = 'pumpfoil_3d_active_group_v1';

export function detectInitialLang(): Lang {
  try {
    const saved = window.localStorage.getItem(LANG_KEY);
    if (saved === 'ja' || saved === 'en') return saved;
  } catch {
    // Ignore storage errors
  }
  if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('ja')) {
    return 'ja';
  }
  return 'en';
}

export function detectInitialTextSize(): TextSize {
  try {
    const saved = window.localStorage.getItem(SIZE_KEY);
    if (saved === 'normal' || saved === 'large' || saved === 'xlarge') return saved;
  } catch {
    // Ignore storage errors
  }
  return 'large';
}

export function detectInitialShowTelemetry(): boolean {
  try {
    return window.localStorage.getItem(TELEMETRY_KEY) !== '0';
  } catch {
    return true;
  }
}

export function persistShowTelemetry(show: boolean): void {
  try {
    window.localStorage.setItem(TELEMETRY_KEY, show ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function detectInitialTelemetryMetrics(): TelemetryMetricsConfig {
  try {
    const raw = window.localStorage.getItem(TELEMETRY_METRICS_KEY);
    if (!raw) return { ...DEFAULT_TELEMETRY_METRICS };
    const parsed = JSON.parse(raw) as Partial<Record<TelemetryMetricKey, unknown>>;
    return {
      speed: typeof parsed.speed === 'boolean' ? parsed.speed : DEFAULT_TELEMETRY_METRICS.speed,
      speedDelta:
        typeof parsed.speedDelta === 'boolean'
          ? parsed.speedDelta
          : DEFAULT_TELEMETRY_METRICS.speedDelta,
      glide: typeof parsed.glide === 'boolean' ? parsed.glide : DEFAULT_TELEMETRY_METRICS.glide,
      power: typeof parsed.power === 'boolean' ? parsed.power : DEFAULT_TELEMETRY_METRICS.power,
      cadence:
        typeof parsed.cadence === 'boolean' ? parsed.cadence : DEFAULT_TELEMETRY_METRICS.cadence,
      hr: typeof parsed.hr === 'boolean' ? parsed.hr : DEFAULT_TELEMETRY_METRICS.hr,
    };
  } catch {
    return { ...DEFAULT_TELEMETRY_METRICS };
  }
}

export function persistTelemetryMetrics(metrics: TelemetryMetricsConfig): void {
  try {
    window.localStorage.setItem(TELEMETRY_METRICS_KEY, JSON.stringify(metrics));
  } catch {
    // Ignore storage errors
  }
}

export function detectInitialTrailColorMode(): TrailColorMode {
  try {
    const saved = window.localStorage.getItem(TRAIL_COLOR_KEY) as TrailColorMode | null;
    if (saved && (TRAIL_COLOR_MODES as readonly string[]).includes(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return 'speed';
}

export function persistTrailColorMode(mode: TrailColorMode): void {
  try {
    window.localStorage.setItem(TRAIL_COLOR_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

export function isGuideDismissed(): boolean {
  try {
    return window.localStorage.getItem(GUIDE_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function persistGuideDismissed(dismissed: boolean): void {
  try {
    if (dismissed) window.localStorage.setItem(GUIDE_DISMISSED_KEY, '1');
    else window.localStorage.removeItem(GUIDE_DISMISSED_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function persistLang(lang: Lang): void {
  try {
    window.localStorage.setItem(LANG_KEY, lang);
  } catch {
    // Ignore storage errors
  }
}

export function persistTextSize(size: TextSize): void {
  try {
    window.localStorage.setItem(SIZE_KEY, size);
  } catch {
    // Ignore storage errors
  }
}

export function getSavedActiveGroupId(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_GROUP_KEY);
  } catch {
    return null;
  }
}

export function persistActiveGroupId(groupId: string | null): void {
  try {
    if (groupId) window.localStorage.setItem(ACTIVE_GROUP_KEY, groupId);
    else window.localStorage.removeItem(ACTIVE_GROUP_KEY);
  } catch {
    // Ignore storage errors
  }
}

export type MapViewMode = '3d' | '2d';
const MAP_VIEW_MODE_KEY = 'pumpfoil_map_view_mode';
const LOCAL_RIDER_COLORS_KEY = 'pumpfoil_rider_board_colors';

export const RIDER_COLOR_SWATCHES = [
  '#f97316', // Orange
  '#ef4444', // Red
  '#ec4899', // Pink
  '#a855f7', // Purple
  '#3b82f6', // Blue
  '#06b6d4', // Cyan
  '#10b981', // Emerald
  '#84cc16', // Lime
  '#facc15', // Yellow
  '#f8fafc', // White
] as const;

export function detectInitialMapViewMode(): MapViewMode {
  try {
    const saved = window.localStorage.getItem(MAP_VIEW_MODE_KEY);
    if (saved === '2d' || saved === '3d') return saved;
  } catch {
    // Ignore storage errors
  }
  return '3d';
}

export function persistMapViewMode(mode: MapViewMode): void {
  try {
    window.localStorage.setItem(MAP_VIEW_MODE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

export function getSavedLocalRiderColors(): { outline: string; center: string } {
  try {
    const raw = window.localStorage.getItem(LOCAL_RIDER_COLORS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { outline?: string; center?: string };
      const outline =
        typeof parsed.outline === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.outline)
          ? parsed.outline.toLowerCase()
          : '#f97316';
      const center =
        typeof parsed.center === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.center)
          ? parsed.center.toLowerCase()
          : '#38bdf8';
      return { outline, center };
    }
  } catch {
    // Ignore storage errors
  }
  return { outline: '#f97316', center: '#38bdf8' };
}

export function persistLocalRiderColors(outline: string, center: string): void {
  try {
    window.localStorage.setItem(LOCAL_RIDER_COLORS_KEY, JSON.stringify({ outline, center }));
  } catch {
    // Ignore storage errors
  }
}

export const TEXT_SIZE_LABELS: Record<Lang, Record<TextSize, string>> = {
  ja: { normal: '小', large: '標準', xlarge: '大' },
  en: { normal: 'S', large: 'M', xlarge: 'L' },
};

export const CAMERA_ZOOM_LABELS: Record<Lang, Record<CameraZoom, string>> = {
  ja: { close: '近', normal: '標準', far: '遠' },
  en: { close: 'Near', normal: 'Mid', far: 'Far' },
};

export const START_TYPE_LABELS: Record<Lang, Record<'dock' | 'beach' | 'flat' | 'wake' | 'other', string>> = {
  ja: {
    dock: 'ドックスタート',
    beach: 'ビーチスタート',
    flat: 'フラット / パドル',
    wake: 'ウェイク / ボート',
    other: 'その他',
  },
  en: {
    dock: 'Dock Start',
    beach: 'Beach Start',
    flat: 'Flat / Paddle',
    wake: 'Wake / Boat',
    other: 'Other',
  },
};

export const UI_TEXT = {
  ja: {
    subtitle: '3D ラン再生 & グループ共有',
    importGpx: 'GPX 読込',
    groupButton: 'グループ',
    saveToGroupBtn: 'グループ保存',
    settingsTitle: '表示設定',
    guideButtonTitle: '使い方・注意事項',
    textSizeTitle: '文字サイズ',
    languageLabel: '言語',
    speedUnitTitle: '速度単位',
    cameraZoomTitle: 'カメラ距離',
    mapViewModeTitle: 'マップ表示',
    mapView3d: '3D',
    mapView2d: '2D',
    telemetryCardTitle: 'テレメトリー表示',
    trailColorTitle: '軌跡カラー',
    trailSolid: '単色',
    toggleShow: '表示',
    toggleHide: '非表示',
    closeLabel: '閉じる',
    fullscreenEnter: 'スッキリ全画面（録画向け）',
    fullscreenExit: '通常表示に戻す',
    dragTitle: 'GPX ファイルをドロップして 3D 再生',
    dragSub: 'すぐに 3D 再生でき、そのままローカルグループへ蓄積・共有できます',
    loadingSample: 'GPX データを読み込み中...',
    errGpxOnly: '.gpx 形式のファイルを選択してください。',
    okLoaded: (title: string, runs: number) =>
      `「${title}」を読み込みました（検出フライト ${runs} 本）`,
    camChase: 'チェイス',
    camSide: '横から',
    camOverview: '俯瞰',
    camOrbit: '回転',
    camFixed: '固定',
    camChaseDesc: 'ボードの後方から滑らかに追従',
    camSideDesc: '真横からフォイルの上下動を確認',
    camOverviewDesc: '北固定で軌跡全体を見渡す',
    camOrbitDesc: 'ボードの周囲をゆっくり周回',
    camFixedDesc: '停止中に地図を動かして固定位置を調整',
    selectRunLabel: 'ランを選択',
    selectCameraLabel: 'カメラ視点を選択',
    playbackSpeedLabel: '再生速度',
    fixedPausedHint: '地図を動かしてカメラ位置を調整 → 再生でそこから追跡',
    fixedResetStart: 'スタート位置に戻す',
    startLabel: 'スタート',
    goalLabel: 'ゴール',
    mapLoadErrorTitle: '3D マップを表示できません',
    mapMissingKey: 'VITE_GOOGLE_MAPS_API_KEY が未設定のため、3D マップを読み込めません。',
    mapAuthFail:
      'Google Maps の認証に失敗しました。APIキーの制限設定または有効化状態を確認してください。',
    webglError:
      'このブラウザ環境では WebGL2 が利用できないため、3D マップを表示できません。',
    mapQuotaFallback2d: 'Google Maps の1日上限を超えたため、2Dでトレイルを表示します。',
    mapErrorFallback2d: 'Google Maps 3D を読み込めないため、2Dでトレイルを表示します。',
    mode2dBadge: '2D トレイル',
    loading3d: '3D マップを読み込み中...',
    preparing3d: '3D シーンを準備中...',
    runFinished: '再生完了',
    pumpEstimatedTag: '推定',
    maxPrefix: '最高',
    gliding: 'グライド',
    legendGlide: 'グライド (<220W)',
    legendCruise: 'クルーズ (220-340W)',
    legendHighPower: 'ハイパワー (340W+)',
    hudSpeed: '速度',
    hudSpeedDelta: '速度増減/p',
    hudPower: 'パワー',
    hudCadence: 'ケイデンス',
    hudHr: '心拍',
    hudGlide: 'グライド',
    pauseTitle: '一時停止',
    playTitle: '再生',
    resetTitle: '最初から再生',
    soundOnTitle: 'パンプ音 ON',
    soundOffTitle: 'パンプ音 OFF',
    secSuffix: '秒',
    avgPrefix: '平均',
    glideShort: 'グライド',
    runListTitle: 'フライト一覧（タップで 3D 切替）',
    showAttempts: '短時間の試行も表示',
    attemptTag: '試行',
    noFlights: '検出されたフライトがありません',
    avgMax: '平均 / 最高',
    cadence: 'ケイデンス',
    avgPower: '平均パワー',
    maxHr: '最大心拍',
    guideTitle: 'PumpFoil 3D の使い方・注意事項',
    guideHowToHeading: '使い方',
    guideSteps: [
      '右上の「GPX 読込」（またはドラッグ＆ドロップ）から GPX ファイルを読み込むと、ログイン不要ですぐに 3D 再生できます。',
      '「グループ」から Google ログインすると、ローカル仲間向けのプライベートグループを作成・招待コード参加し、GPX セッションを蓄積してメンバー全員で 3D 閲覧・ランキング比較できます。',
      '上部のドロップダウンでラン切替とカメラ視点（チェイス / 横から / 俯瞰 / 回転 / 固定）を選び、下部のドックで再生・シーク・倍速（1x〜64x）を操作できます。',
    ],
    guideNotesHeading: 'データに関する注意事項',
    guideNotes: [
      '加速度・ケイデンス（ストローク数）が記録されていない GPX データでは、パンプのアクション（ボードの上下動・波紋・回数）はフライト速度と加速度変化から計算した「推定値」で再生されます（HUD に「推定」と表示）。',
      'FoilMotion 以外の GPX ファイルは、読み込み時に GPS のスパイク除去と軽めの座標スムージングを自動適用します（距離タグが無く速度タグがある場合は、速度の積分値から距離を算出します）。',
      'GPX ファイルを読み込んだだけではローカルプレビューとして扱われ、「グループ保存」を押したセッションのみ参加中のグループメンバーへ共有・蓄積されます。',
    ],
    guideDontShowAgain: '次回から起動時に表示しない',
    guideStartButton: '3D 再生をはじめる',

    // Group & Archive UI
    groupDrawerTitle: 'ローカルグループ・アーカイブ',
    signInPromptTitle: 'ローカルグループでセッションを蓄積・共有',
    signInPromptBody:
      'Google アカウントでログインすると、ローカル仲間だけのグループを作成したり招待コードで参加し、GPX ログ・ギア構成・ランキングをみんなで共有して 3D 再生できます。',
    signInWithGoogle: 'Google でログイン',
    openInBrowserToSignIn: 'ブラウザで開いてログイン',
    popupBlockedHint:
      'ポップアップがブロックされたかプレビュー画面内です。下のリンクから新しいタブで開いてログインしてください。',
    signOut: 'ログアウト',
    pendingInviteBanner: (code: string) =>
      `招待コード ${code} が指定されています。ログインすると参加できます。`,
    createGroupTab: '新規グループ作成',
    joinGroupTab: '招待コードで参加',
    groupNameLabel: 'グループ名',
    groupNamePlaceholder: '例: 湘南パンプフォイル部',
    homeSpotLabel: 'ホームスポット（任意）',
    homeSpotPlaceholder: '例: 逗子 / 材木座',
    groupDescLabel: '説明・メモ（任意）',
    groupDescPlaceholder: '例: 週末ドックスタート練習ログ共有グループ',
    riderNameLabel: 'あなたのライダー名',
    riderNamePlaceholder: '例: Kenji',
    createGroupSubmit: 'グループを作成',
    inviteCodeLabel: '招待コード',
    inviteCodePlaceholder: '例: PF-8K3M-9X2Q',
    lookupInviteBtn: 'グループを確認',
    joinGroupSubmit: 'このグループに参加',
    inviteNotFound: '招待コードが見つかりませんでした。コードを確認してください。',
    inviteFoundPreview: (name: string) => `参加先グループ: ${name}`,
    switchGroup: 'グループ切替',
    addOrJoinGroup: 'グループを作成 / 参加',
    tabSessions: 'セッション一覧',
    tabLeaderboard: 'ランキング',
    tabMembers: 'メンバー・招待',
    uploadAndSaveGpx: 'GPX を選んでグループに蓄積',
    saveCurrentPreview: '現在表示中の GPX をこのグループに保存',
    localPreviewBadge: '未保存プレビュー',
    groupSavedBadge: 'グループ保存済',
    searchPlaceholder: 'タイトル・スポット・ギア・メモで検索...',
    filterAllRiders: '全ライダー',
    filterAllSpots: '全スポット',
    sortNewest: '日付が新しい順',
    sortLongestTime: '最長フライト時間順',
    sortLongestDist: '最長フライト距離順',
    sortBestGlide: '平均グライド効率順',
    sortMaxSpeed: '最高速度順',
    kpiSessions: '蓄積セッション',
    kpiFlights: '合計フライト',
    kpiBestTime: '最長時間',
    kpiBestDist: '最長距離',
    noSessionsYet: 'まだセッションが蓄積されていません',
    noSessionsHint: 'GPX ファイルを読み込んで「グループ保存」すると、メンバー全員で 3D 再生・比較できます。',
    noMatchingSessions: '条件に一致するセッションが見つかりません',
    replayIn3d: '3D 再生',
    nowPlaying: '再生中',
    editMeta: '編集',
    deleteBtn: '削除',
    confirmDelete: '本当に削除？',
    cancelBtn: 'キャンセル',
    flightsUnit: '本',
    lbLongestTime: '最長フライト時間',
    lbLongestDist: '最長フライト距離',
    lbBestGlide: '最高グライド (m/p)',
    lbTopSpeed: '最高速度',
    lbTotalFlight: '累計フライト時間',
    lbTapToReplay: 'タップで該当ランを 3D 再生',
    lbNoData: 'ランキング対象のデータがまだありません',
    inviteCardTitle: 'ローカル仲間を招待',
    inviteCardHint: '招待リンクやコードを LINE・Discord 等で共有すると、このグループのメンバーだけがデータを閲覧・蓄積できます。',
    copyInviteLink: '招待リンクをコピー',
    copyInviteCode: 'コードをコピー',
    copied: 'コピーしました！',
    rotateInviteCode: 'コード再発行',
    rotateInviteConfirm: '古い招待コードは無効になります。再発行しますか？',
    myProfileTitle: 'マイプロフィール（表示名・ボードカラー）',
    riderColorsTitle: 'イメージカラー（ボード配色）',
    boardOutlineColorLabel: '色1：ボードの枠',
    boardCenterColorLabel: '色2：ボードの中心線',
    riderColorCustom: '自由選択',
    saveBtn: '保存',
    groupInfoTitle: 'グループ情報',
    membersTitle: '参加メンバー',
    ownerBadge: '管理者',
    memberBadge: 'メンバー',
    removeMemberBtn: '退出させる',
    leaveGroupBtn: 'このグループから抜ける',
    leaveGroupConfirm: '本当にこのグループから抜けますか？',
    saveModalTitle: 'グループにセッションを蓄積',
    editModalTitle: 'セッション情報を編集',
    sessionTitleLabel: 'セッション名',
    spotLabel: 'スポット',
    spotPlaceholder: '例: 逗子マリーナ桟橋',
    startTypeLabel: 'スタート方法',
    frontWingLabel: 'フロントウィング',
    frontWingPlaceholder: '例: Axis PNG 1300 / AFS Silk 1050',
    stabilizerLabel: 'スタビライザー',
    stabilizerPlaceholder: '例: Progressive 400',
    mastLabel: 'マスト',
    mastPlaceholder: '例: Carbon 75cm',
    boardLabel: 'ボード',
    boardPlaceholder: '例: DIY 90cm',
    conditionsLabel: 'コンディション（任意）',
    conditionsPlaceholder: '例: 微風 2m/s・フラット水面・上げ潮',
    notesLabel: 'メモ・振り返り（任意）',
    notesPlaceholder: '例: 後半ピッチが安定してグライドが伸びた',
    quickFillGear: 'グループで最近使ったギアから入力',
    saving: '保存中...',
    saveToGroupSubmit: 'グループに保存して共有',
    updateSessionSubmit: '変更を保存',
    okSavedToGroup: (title: string) => `「${title}」をグループに蓄積しました`,
    okUpdatedSession: 'セッション情報を更新しました',
    okDeletedSession: 'セッションを削除しました',
    okCreatedGroup: (name: string) => `グループ「${name}」を作成しました`,
    okJoinedGroup: (name: string) => `グループ「${name}」に参加しました`,
    okUpdatedProfile: 'ライダー名を更新しました',
    okRotatedInvite: '新しい招待コードを発行しました',
    okLeftGroup: 'グループから退出しました',
    needGroupBeforeSave: '保存先のグループを作成するか招待コードで参加してください。',
    tabGear: 'マイギア',
    savedQuiverTitle: (count: number) => `マイギア (${count})`,
    addGearBtn: 'ギアを追加',
    editGearTitle: 'ギアを編集',
    newGearTitle: '新しいギアを登録',
    gearNameLabel: 'セットアップ名',
    gearNamePlaceholder: '例: AXIS ART PRO 1401',
    gearNotesLabel: 'フューサレージ・シム・メモ（任意）',
    gearNotesPlaceholder: '例: フューサレージ56cm / シム+0.5°',
    gearStabShort: 'Stab',
    gearMastShort: 'Mast',
    gearBoardShort: 'Board',
    gearSessionsStat: (count: number) => `セッション: ${count}`,
    gearLongestStat: (dur: string) => `最長フライト: ${dur}`,
    noGearYet: '登録されたギアはまだありません',
    noGearHint: '自分のフォイル・マスト・ボード構成を登録しておくと、セッション保存時に1タップで入力でき、ギア別の最長フライトも自動集計されます。',
    selectFromMyQuiver: 'マイギアから選択',
    saveToMyQuiverCheck: 'この構成をマイギアにも保存する',
    okSavedGear: (name: string) => `マイギアに「${name}」を登録しました`,
    okUpdatedGear: 'ギア構成を更新しました',
    okDeletedGear: 'ギア構成を削除しました',
  },
  en: {
    subtitle: '3D Run Replay & Local Crew Archive',
    importGpx: 'Load GPX',
    groupButton: 'Group',
    saveToGroupBtn: 'Save to Group',
    settingsTitle: 'Display Settings',
    guideButtonTitle: 'Guide & Notes',
    textSizeTitle: 'Text Size',
    languageLabel: 'Language',
    speedUnitTitle: 'Speed Unit',
    cameraZoomTitle: 'Camera Distance',
    mapViewModeTitle: 'Map View',
    mapView3d: '3D',
    mapView2d: '2D',
    telemetryCardTitle: 'Telemetry Card',
    trailColorTitle: 'Trail Color',
    trailSolid: 'Solid',
    toggleShow: 'Show',
    toggleHide: 'Hide',
    closeLabel: 'Close',
    fullscreenEnter: 'Clean Fullscreen',
    fullscreenExit: 'Exit Fullscreen',
    dragTitle: 'Drop a GPX File to Replay in 3D',
    dragSub: 'Instant 3D replay — save to your local group anytime',
    loadingSample: 'Loading GPX session...',
    errGpxOnly: 'Please select a valid .gpx file.',
    okLoaded: (title: string, runs: number) => `Loaded "${title}" (${runs} flights detected)`,
    camChase: 'Chase',
    camSide: 'Side',
    camOverview: 'Overview',
    camOrbit: 'Orbit',
    camFixed: 'Fixed',
    camChaseDesc: 'Smooth rear follow behind the board',
    camSideDesc: 'Side profile to watch foil lift & pitch',
    camOverviewDesc: 'North-up view of the full track',
    camOrbitDesc: 'Slowly orbits around the rider',
    camFixedDesc: 'Pause & move map to pick your tripod spot',
    selectRunLabel: 'Select Run',
    selectCameraLabel: 'Select Camera Angle',
    playbackSpeedLabel: 'Playback Speed',
    fixedPausedHint: 'Move map to set camera spot · Press Play to track',
    fixedResetStart: 'Reset to Start',
    startLabel: 'Start',
    goalLabel: 'Finish',
    mapLoadErrorTitle: 'Unable to display 3D map',
    mapMissingKey: 'Missing VITE_GOOGLE_MAPS_API_KEY. Unable to load 3D Maps.',
    mapAuthFail:
      'Google Maps authentication failed. Please check API key restrictions and enabled services.',
    webglError: 'WebGL2 is not available in this browser, so 3D Maps cannot render.',
    mapQuotaFallback2d: 'Google Maps daily limit exceeded — displaying trail in 2D.',
    mapErrorFallback2d: 'Unable to load Google Maps 3D — displaying trail in 2D.',
    mode2dBadge: '2D Trail',
    loading3d: 'Loading 3D map...',
    preparing3d: 'Preparing 3D scene...',
    runFinished: 'Finished',
    pumpEstimatedTag: 'EST',
    maxPrefix: 'Max',
    gliding: 'Gliding',
    legendGlide: 'Glide (<220W)',
    legendCruise: 'Cruise (220-340W)',
    legendHighPower: 'High Power (340W+)',
    hudSpeed: 'Speed',
    hudSpeedDelta: 'ΔSpeed/p',
    hudPower: 'Power',
    hudCadence: 'Cadence',
    hudHr: 'HR',
    hudGlide: 'Glide',
    pauseTitle: 'Pause',
    playTitle: 'Play',
    resetTitle: 'Restart',
    soundOnTitle: 'Pump audio ON',
    soundOffTitle: 'Pump audio OFF',
    secSuffix: 's',
    avgPrefix: 'Avg',
    glideShort: 'Glide',
    runListTitle: 'Flights (Tap to Replay in 3D)',
    showAttempts: 'Show short attempts',
    attemptTag: 'Attempt',
    noFlights: 'No flights detected',
    avgMax: 'Avg / Max',
    cadence: 'Cadence',
    avgPower: 'Avg Power',
    maxHr: 'Max HR',
    guideTitle: 'How to Use & Notes',
    guideHowToHeading: 'How to Use',
    guideSteps: [
      'Tap "Load GPX" at the top right (or drag & drop a .gpx file) to replay your session immediately — no account needed for local preview.',
      'Open "Group" and sign in with Google to create a private local crew or join via invite code, archive GPX runs with gear notes, and replay any teammate\'s flight in 3D.',
      'Use the top dropdowns to switch runs and camera angles (Chase / Side / Overview / Orbit / Fixed), and the bottom dock for play, scrubbing, and speed (1x–64x).',
    ],
    guideNotesHeading: 'Important Notes',
    guideNotes: [
      'When a GPX file has no accelerometer or cadence data, pump actions, oscillation, ripples, and pump counts are estimated from flight speed changes, marked "EST" on the HUD.',
      'For non-FoilMotion GPX files, GPS spike removal and light coordinate smoothing are applied automatically on import (when <distance> is absent but <speed> is present, distance is computed by integrating <speed>).',
      'Dropped GPX files remain local previews until you explicitly click "Save to Group", which shares them exclusively with members of your selected local group.',
    ],
    guideDontShowAgain: "Don't show again on startup",
    guideStartButton: 'Start 3D Replay',

    // Group & Archive UI
    groupDrawerTitle: 'Local Group Archive',
    signInPromptTitle: 'Archive & Replay Runs with Your Local Crew',
    signInPromptBody:
      'Sign in with Google to create a private local group or join via an invite code. Save GPX sessions with gear & spot notes, browse leaderboards, and replay teammates\' runs in 3D.',
    signInWithGoogle: 'Sign in with Google',
    openInBrowserToSignIn: 'Open in Browser to Sign In',
    popupBlockedHint:
      'Sign-in popup was blocked or opened in an embedded view. Open the app in a standalone browser tab to sign in.',
    signOut: 'Sign Out',
    pendingInviteBanner: (code: string) =>
      `Invite code ${code} detected. Sign in to join this group.`,
    createGroupTab: 'Create Group',
    joinGroupTab: 'Join with Code',
    groupNameLabel: 'Group Name',
    groupNamePlaceholder: 'e.g. Shonan Dockstart Crew',
    homeSpotLabel: 'Home Spot (optional)',
    homeSpotPlaceholder: 'e.g. Zushi Marina',
    groupDescLabel: 'Description (optional)',
    groupDescPlaceholder: 'e.g. Weekend dockstart sessions & gear logs',
    riderNameLabel: 'Your Rider Name',
    riderNamePlaceholder: 'e.g. Kenji',
    createGroupSubmit: 'Create Group',
    inviteCodeLabel: 'Invite Code',
    inviteCodePlaceholder: 'e.g. PF-8K3M-9X2Q',
    lookupInviteBtn: 'Check Code',
    joinGroupSubmit: 'Join This Group',
    inviteNotFound: 'Invite code not found. Please double-check with your group owner.',
    inviteFoundPreview: (name: string) => `Group found: ${name}`,
    switchGroup: 'Switch Group',
    addOrJoinGroup: 'Create / Join Group',
    tabSessions: 'Sessions',
    tabLeaderboard: 'Leaderboard',
    tabMembers: 'Members & Invite',
    uploadAndSaveGpx: 'Upload GPX to Group',
    saveCurrentPreview: 'Save Current GPX to This Group',
    localPreviewBadge: 'Local Preview',
    groupSavedBadge: 'Group Saved',
    searchPlaceholder: 'Search title, spot, wing, notes...',
    filterAllRiders: 'All Riders',
    filterAllSpots: 'All Spots',
    sortNewest: 'Newest First',
    sortLongestTime: 'Longest Flight Time',
    sortLongestDist: 'Longest Distance',
    sortBestGlide: 'Best Glide Efficiency',
    sortMaxSpeed: 'Top Speed',
    kpiSessions: 'Sessions',
    kpiFlights: 'Total Flights',
    kpiBestTime: 'Longest Time',
    kpiBestDist: 'Max Distance',
    noSessionsYet: 'No sessions archived yet',
    noSessionsHint: 'Upload a GPX file or save your currently loaded GPX to share 3D replays with the crew.',
    noMatchingSessions: 'No sessions match your filters',
    replayIn3d: 'Replay 3D',
    nowPlaying: 'Playing',
    editMeta: 'Edit',
    deleteBtn: 'Delete',
    confirmDelete: 'Confirm Delete?',
    cancelBtn: 'Cancel',
    flightsUnit: 'runs',
    lbLongestTime: 'Longest Flight',
    lbLongestDist: 'Max Distance',
    lbBestGlide: 'Best Glide (m/p)',
    lbTopSpeed: 'Top Speed',
    lbTotalFlight: 'Total Flight Time',
    lbTapToReplay: 'Tap to replay that exact run in 3D',
    lbNoData: 'No flights recorded yet',
    inviteCardTitle: 'Invite Local Riders',
    inviteCardHint: 'Share the invite link or code with your local crew so only members can view and add sessions.',
    copyInviteLink: 'Copy Invite Link',
    copyInviteCode: 'Copy Code',
    copied: 'Copied!',
    rotateInviteCode: 'Regenerate Code',
    rotateInviteConfirm: 'The old invite code will stop working. Regenerate?',
    myProfileTitle: 'My Rider Profile & Board Colors',
    riderColorsTitle: 'Rider Image Colors (Board)',
    boardOutlineColorLabel: 'Color 1: Board Outline',
    boardCenterColorLabel: 'Color 2: Centerline',
    riderColorCustom: 'Custom',
    saveBtn: 'Save',
    groupInfoTitle: 'Group Info',
    membersTitle: 'Members',
    ownerBadge: 'Owner',
    memberBadge: 'Member',
    removeMemberBtn: 'Remove',
    leaveGroupBtn: 'Leave Group',
    leaveGroupConfirm: 'Are you sure you want to leave this group?',
    saveModalTitle: 'Save Session to Group',
    editModalTitle: 'Edit Session Details',
    sessionTitleLabel: 'Session Title',
    spotLabel: 'Spot',
    spotPlaceholder: 'e.g. Zushi Marina Dock',
    startTypeLabel: 'Start Type',
    frontWingLabel: 'Front Wing',
    frontWingPlaceholder: 'e.g. Axis PNG 1300 / AFS Silk 1050',
    stabilizerLabel: 'Stabilizer',
    stabilizerPlaceholder: 'e.g. Progressive 400',
    mastLabel: 'Mast',
    mastPlaceholder: 'e.g. Carbon 75cm',
    boardLabel: 'Board',
    boardPlaceholder: 'e.g. DIY 90cm',
    conditionsLabel: 'Conditions (optional)',
    conditionsPlaceholder: 'e.g. 4 kt light breeze, glassy water',
    notesLabel: 'Notes (optional)',
    notesPlaceholder: 'e.g. Smooth cadence on second half of run #4',
    quickFillGear: 'Quick-fill from recent crew gear',
    saving: 'Saving...',
    saveToGroupSubmit: 'Save & Share with Group',
    updateSessionSubmit: 'Save Changes',
    okSavedToGroup: (title: string) => `Saved "${title}" to the group archive`,
    okUpdatedSession: 'Session details updated',
    okDeletedSession: 'Session deleted',
    okCreatedGroup: (name: string) => `Created group "${name}"`,
    okJoinedGroup: (name: string) => `Joined group "${name}"`,
    okUpdatedProfile: 'Rider name updated',
    okRotatedInvite: 'Generated a new invite code',
    okLeftGroup: 'Left the group',
    needGroupBeforeSave: 'Create or join a local group first to save sessions.',
    tabGear: 'Quiver',
    savedQuiverTitle: (count: number) => `Saved Quiver (${count})`,
    addGearBtn: 'Add Setup',
    editGearTitle: 'Edit Gear Setup',
    newGearTitle: 'Add Gear Setup',
    gearNameLabel: 'Setup Name',
    gearNamePlaceholder: 'e.g. AXIS ART PRO 1401',
    gearNotesLabel: 'Fuselage / Shim / Notes (optional)',
    gearNotesPlaceholder: 'e.g. Fuselage 56cm / +0.5° shim',
    gearStabShort: 'Stab',
    gearMastShort: 'Mast',
    gearBoardShort: 'Board',
    gearSessionsStat: (count: number) => `Sessions: ${count}`,
    gearLongestStat: (dur: string) => `Longest Flight: ${dur}`,
    noGearYet: 'No gear setups saved yet',
    noGearHint: 'Save your foil, mast, and board setups to fill session logs in one tap and track your longest flight per setup.',
    selectFromMyQuiver: 'Select from Saved Quiver',
    saveToMyQuiverCheck: 'Also save this setup to My Quiver',
    okSavedGear: (name: string) => `Saved "${name}" to My Quiver`,
    okUpdatedGear: 'Gear setup updated',
    okDeletedGear: 'Gear setup deleted',
  },
} as const;
