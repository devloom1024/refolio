export type MessageRole = "user" | "assistant" | "system" | "unknown";

export type ImageGalleryLayout = "bento" | "grid" | "stack";

export type GalleryImageItem = {
  src: string;
  assetHash?: string;
  alt: string;
  caption?: string;
  sourceUrl?: string;
};

export type Block =
  | { type: "text"; value: string }
  | { type: "markdown"; value: string }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "formula"; value: string; display: "inline" | "block" }
  | { type: "mathml"; markup: string; display: "inline" | "block" }
  | { type: "svg"; markup: string }
  | { type: "image"; src: string; alt: string }
  | { type: "image-gallery"; layout: ImageGalleryLayout; images: GalleryImageItem[] }
  | { type: "link"; href: string; label: string }
  | { type: "unknown"; component: string; fallback: string };

export type ClientDefinedWidgetData = {
  category?: string;
  widgetType?: string;
  language?: string;
  content?: string;
  matchedText?: string;
};

export type InteractiveData = {
  kind: "dil";
  code?: string;
  constants?: Record<string, unknown>;
  requiredComponents?: string[];
  appData?: Record<string, unknown>;
  clientDefinedWidgets?: Record<string, ClientDefinedWidgetData>;
  rawSource?: string;
  fallbackMarkdown?: string;
};

export type ContentBlock =
  | Block
  | { type: "dil"; interactive: InteractiveData; fallbackMarkdown?: string };

export type Message = {
  id: string;
  role: MessageRole;
  label: string;
  blocks: Block[];
  order: number;
  interactive?: InteractiveData;
  customTitle?: string;
  chapterId?: string;
  chapterTitle?: string;
  sourceConversationId?: string;
  sourceConversationTitle?: string;
  isCustomNote?: boolean;
};

export type ExportAsset = {
  id: string;
  kind: "image" | "svg" | "font" | "other";
  mime: string;
  sourceUrl?: string;
  localPath?: string;
  assetHash?: string;
  content?: string | Uint8Array;
  status: "embedded" | "downloaded" | "external" | "failed";
};

export type FidelitySnapshot = {
  messageFragments: Record<string, string>;
  stylesheets: string[];
  inlineStyles: string[];
};

export type ConversationMetadata = {
  capturedAt?: string;
  conversationCreatedAt?: string;
  messageCount: number;
};

export type ExportPageNavigation = {
  indexHref?: string;
  indexLabel?: string;
  prevHref?: string;
  prevLabel?: string;
  nextHref?: string;
  nextLabel?: string;
  positionLabel?: string;
};

export type SourceProvider = "chatgpt" | "web" | "claude-code" | "claude-web" | "manual" | (string & {});
export type SourceContentKind = "conversation" | "article" | "session-log" | "note";

export type ConversationDocument = {
  id: string;
  title: string;
  sourceUrl: string;
  source: ParseSource;
  provider?: SourceProvider;
  contentKind?: SourceContentKind;
  providerMeta?: Record<string, unknown>;
  messages: Message[];
  assets: ExportAsset[];
  metadata: ConversationMetadata;
  fidelity?: FidelitySnapshot;
  navigation?: ExportPageNavigation;
};

/** Generalized multi-source capture document alias (backward-compatible with ConversationDocument). */
export type CapturedDocument = ConversationDocument;

export type ExportBundleFile = {
  path: string;
  mime: string;
  content: string | Uint8Array;
};

export type ExportBundle = {
  entry: string;
  files: ExportBundleFile[];
};

export type ParseSource = "api-json" | "embedded-json" | "dom" | "none";
export type PageType = "conversation" | "share" | "home" | "unsupported";
export type ErrorCode =
  | "UNSUPPORTED_PAGE"
  | "NO_MESSAGES"
  | "NO_SELECTION"
  | "STALE_SELECTION"
  | "CONTENT_DISCONNECTED"
  | "UNSUPPORTED_FORMAT"
  | "EMPTY_EXPORT"
  | "DOWNLOAD_FAILED"
  | "PARSE_FAILED";

export type ParseResult = {
  source: ParseSource;
  provider?: SourceProvider;
  contentKind?: SourceContentKind;
  messages: Message[];
  title?: string;
  errorCode?: "NO_MESSAGES" | "PARSE_FAILED";
};

export type PageResult = {
  supported: boolean;
  adapterId?: string;
  provider?: SourceProvider;
  pageType?: PageType;
  conversationId?: string;
  shareId?: string;
  errorCode?: "UNSUPPORTED_PAGE";
  message: string;
};

export type ExportFormat = "source-package" | "markdown" | "markdown-package" | "mdx-package" | "html" | "html-package";
export type ExportSplitMode = "single" | "per-message" | "per-page" | "per-section";
export type PerMessageNaming = "index-title" | "index-role" | "title-only";

export type SourceConversation = {
  id: string;
  document: ConversationDocument;
  importedAt: string;
  selectedMessageIds?: string[];
  initialExclusions?: MessageExclusions;
};

export type BlockOrigin = {
  conversationId: string;
  messageId: string;
  sourceTitle?: string;
  sourceRole?: MessageRole;
  segmentIndex?: number;
  isModified?: boolean;
};

type BasePageBlock = {
  id: string;
  included?: boolean;
  origin?: BlockOrigin;
};

export type PageMarkdownBlock = BasePageBlock & {
  kind: "markdown";
  title?: string;
  markdown: string;
};

export type PageCodeBlock = BasePageBlock & {
  kind: "code";
  language?: string;
  code: string;
  filename?: string;
};

export type PageFormulaBlock = BasePageBlock & {
  kind: "formula";
  latex: string;
  display?: "block";
};

export type PageTableBlock = BasePageBlock & {
  kind: "table";
  headers: string[];
  rows: string[][];
};

export type PageCalloutBlock = BasePageBlock & {
  kind: "callout";
  variant?: "note" | "tip" | "info" | "warning";
  title?: string;
  markdown: string;
};

export type PageImageBlock = BasePageBlock & {
  kind: "image";
  src: string;
  assetHash?: string;
  alt: string;
  caption?: string;
};

export type PageImageGalleryBlock = BasePageBlock & {
  kind: "image-gallery";
  layout: ImageGalleryLayout;
  images: GalleryImageItem[];
  caption?: string;
};

export type PageSvgBlock = BasePageBlock & {
  kind: "svg";
  markup: string;
  assetHash?: string;
  title?: string;
  caption?: string;
};

export type PageWidgetBlock = BasePageBlock & {
  kind: "dil-widget";
  title?: string;
  caption?: string;
  interactive: InteractiveData;
};

export type PageMathmlBlock = BasePageBlock & {
  kind: "mathml";
  markup: string;
  display: "inline" | "block";
};

export type PageUnknownBlock = BasePageBlock & {
  kind: "unknown";
  component: string;
  fallback: string;
};

export type PageBlock =
  | PageMarkdownBlock
  | PageCodeBlock
  | PageFormulaBlock
  | PageTableBlock
  | PageCalloutBlock
  | PageImageBlock
  | PageImageGalleryBlock
  | PageSvgBlock
  | PageWidgetBlock
  | PageMathmlBlock
  | PageUnknownBlock;

export type PageBlockKind = PageBlock["kind"];

export type ProjectPage = {
  id: string;
  title: string;
  summary?: string;
  included?: boolean;
  blocks: PageBlock[];
};

export type ProjectSection = {
  id: string;
  title: string;
  collapsed?: boolean;
  pages: ProjectPage[];
};

export type PageInitStrategy =
  | "assistant-per-page"
  | "qa-pair-per-page"
  | "whole-session-one-page";

export type SourceSortOrder = "selection" | "natural-title" | "created-time";

export type ProjectPublishStatus = "draft" | "published";

export type ProjectLogo = {
  assetHash: string;
  mime: "image/png" | "image/jpeg" | "image/webp";
  dataUrl?: string;
};

export type StudioProject = {
  schemaVersion: 3;
  id: string;
  title: string;
  description?: string;
  logo?: ProjectLogo;
  slug?: string;
  publishStatus?: ProjectPublishStatus;
  siteEntryPageId?: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
  sections: ProjectSection[];
  assets?: ExportAsset[];
  exportSettings?: ExportSettings;
};

export type SiteThemePreset = "minimal" | "editorial";

export type SiteThemeImage = {
  mime: "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/avif";
  base64: string;
};

export type SiteTemplatePage = "home" | "project" | "article";
export type SitePageTemplates = Partial<Record<SiteTemplatePage, string>>;

export type SiteThemePack = {
  version: 1;
  id: string;
  name: string;
  preset: SiteThemePreset;
  tokens?: {
    accentColor?: string;
    background?: { light: string; dark: string };
    text?: { light: string; dark: string };
    fontFamily?: string;
    contentWidth?: number;
    pageGutter?: number;
  };
  css?: string;
  templates?: SitePageTemplates;
  logo?: SiteThemeImage;
  cover?: SiteThemeImage;
};

export type SiteNavLink = {
  label: string;
  href: string;
};

export type SiteConfig = {
  title: string;
  description: string;
  basePath: string;
  siteUrl?: string;
  theme: SiteThemePreset;
  themeId?: string;
  customThemes?: SiteThemePack[];
  projectSelectionConfigured?: boolean;
  accentColor?: string;
  footerText?: string;
  navLinks?: SiteNavLink[];
  showSourceAttribution?: boolean;
};

export const DEFAULT_SITE_CONFIG: SiteConfig = {
  title: "Refolio Tutorials",
  description: "精选互动教程与知识库",
  basePath: "/",
  theme: "minimal",
  footerText: "Built with Refolio",
  navLinks: [],
  showSourceAttribution: false
};

export type WorkspaceMessageItem = {
  kind: "message";
  id: string;
  conversationId: string;
  messageId: string;
  customTitle?: string;
  excludedSegments?: number[];
  editedBlocks?: Block[];
  included?: boolean;
};

export type WorkspaceMarkdownItem = {
  kind: "custom-markdown";
  id: string;
  title?: string;
  markdown: string;
  included?: boolean;
};

export type WorkspaceItem = WorkspaceMessageItem | WorkspaceMarkdownItem;

export type WorkspaceChapter = {
  id: string;
  title: string;
  items: WorkspaceItem[];
};

export type WorkspaceDocument = {
  schemaVersion: 1;
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  conversations: Record<string, ConversationDocument>;
  chapters: WorkspaceChapter[];
  assets: ExportAsset[];
  exportSettings?: ExportSettings;
};

export type ExportSettings = {
  splitMode: ExportSplitMode;
  perMessageNaming: PerMessageNaming;
  includeIndex: boolean;
  showBlockTrimControls: boolean;
  hideExcludedBlocks: boolean;
  resetSelectionAfterExport: boolean;
};

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  splitMode: "single",
  perMessageNaming: "index-title",
  includeIndex: true,
  showBlockTrimControls: true,
  hideExcludedBlocks: false,
  resetSelectionAfterExport: false
};

export type MessageExclusions = Record<string, number[]>;

export type ExportResult =
  | { ok: true; content: string; mime: string; extension: "md" | "html"; encoding?: "utf8" }
  | { ok: true; content: string; mime: "application/zip"; extension: "zip"; encoding: "base64" }
  | { ok: false; errorCode: ErrorCode };

export type PanelSnapshot = {
  messages: Message[];
  selectedIds: string[];
  notice?: ErrorCode | "PARTIAL_SELECTION_INVALIDATED";
};

export type MessagesResponse = {
  url: string;
  title: string;
  source: ParseSource;
  provider?: SourceProvider;
  summaries: Array<{ id: string; role: MessageRole; label: string; order: number; excerpt?: string; hasInteractive?: boolean }>;
  messageIds: string[];
  revision?: string;
};

export type MessagesErrorResponse = {
  ok: false;
  errorCode: ErrorCode;
  message: string;
};
