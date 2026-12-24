import type {
  ConversationDocument,
  ErrorCode,
  MessagesErrorResponse,
  MessagesResponse,
  PageResult,
  ParseResult,
  SourceContentKind,
  SourceProvider
} from "@core/contracts";
import type { FetchLike } from "../extension/chatgpt-api";

export type PageResponse = MessagesResponse | MessagesErrorResponse;

export type AdapterReadOptions = {
  forceRefresh?: boolean;
  fetchImpl?: FetchLike;
};

export type FetchByUrlResult =
  | { ok: true; document: ConversationDocument }
  | { ok: false; errorCode: ErrorCode; message: string };

export type BrowserCaptureAdapter = {
  readonly id: string;
  readonly name: string;
  readonly provider: SourceProvider;
  readonly contentKind: SourceContentKind;
  readonly supportedHosts: readonly string[];
  match(url: string): PageResult;
  readPageAsync(
    document: Document,
    url: string,
    options?: AdapterReadOptions
  ): Promise<{ parsed: ParseResult; response: PageResponse }>;
  fetchByUrl?(url: string, fetchImpl?: FetchLike): Promise<FetchByUrlResult>;
  observePage?(
    document: Document,
    getUrl: () => string,
    publish: (snapshot: PageResponse) => void,
    fetchImpl?: FetchLike
  ): () => void;
  clearCache(): void;
};
