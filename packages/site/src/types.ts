import type {
  ExportBundleFile,
  SiteConfig,
  SourceConversation,
  StudioProject
} from "@core/contracts";

export type SiteTocHeading = {
  id: string;
  level: 2 | 3;
  text: string;
};

export type SiteSearchEntry = {
  id: string;
  title: string;
  projectTitle: string;
  projectSlug: string;
  sectionTitle: string;
  href: string;
  excerpt: string;
  text: string;
  headings: SiteTocHeading[];
  tags: string[];
};

export type SiteAssetRef = {
  path: string;
  assetHash: string;
  mime?: string;
};

export type CompiledSitePage = {
  id: string;
  projectId: string;
  projectTitle: string;
  projectSlug: string;
  sectionId: string;
  sectionTitle: string;
  sectionSlug: string;
  title: string;
  summary?: string;
  slug: string;
  path: string;
  html: string;
  headings: SiteTocHeading[];
  plainText: string;
  readingMinutes: number;
  wordCount: number;
  hasInteractive: boolean;
  sourceAttribution?: Array<{ title: string; url?: string }>;
};

export type CompiledSiteSection = {
  id: string;
  title: string;
  slug: string;
  pages: CompiledSitePage[];
};

export type CompiledSiteProject = {
  id: string;
  title: string;
  description?: string;
  logoPath?: string;
  slug: string;
  tags: string[];
  updatedAt: string;
  indexPath: string;
  firstPagePath?: string;
  pageCount: number;
  sections: CompiledSiteSection[];
};

export type SiteManifest = {
  version: 1;
  title: string;
  description: string;
  theme: SiteConfig["theme"];
  themeId?: string;
  basePath: string;
  publishedAt: string;
  projects: Array<{
    id: string;
    title: string;
    slug: string;
    description?: string;
    tags: string[];
    pageCount: number;
    updatedAt: string;
    indexPath: string;
    firstPagePath?: string;
  }>;
};

export type SiteBuildInput = {
  config: SiteConfig;
  projects: StudioProject[];
  sources: Record<string, SourceConversation>;
  publishedAt?: string;
};

export type SiteBuildStats = {
  projectCount: number;
  pageCount: number;
  assetCount: number;
  fileCount: number;
};

export type SiteBuildResult = {
  files: ExportBundleFile[];
  diskAssetRefs: SiteAssetRef[];
  manifest: SiteManifest;
  stats: SiteBuildStats;
};
