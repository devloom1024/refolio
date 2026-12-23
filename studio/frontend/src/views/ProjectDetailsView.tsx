import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, FilePlus2, Sparkles } from "lucide-react";
import type { SourceConversation } from "@core/contracts";
import type { StudioMdxProject } from "../lib/workspace-project";
import { Button } from "@refolio/ui/components/button";
import { Input } from "@refolio/ui/components/input";
import { RadioGroup, RadioGroupItem } from "@refolio/ui/components/radio-group";
import { Textarea } from "@refolio/ui/components/textarea";
import { ProjectMark } from "../components/ProjectMark";
import { ProjectSourcePicker, useProjectSourceSelection, type ProjectSourceOptions } from "../components/ProjectSourcePicker";
import { cn } from "../lib/utils";
import type { ProjectDetails } from "../state/useStudioStore";
import { uploadProjectLogo } from "../storage/studio-db";

type Generation = { sources: SourceConversation[]; options: ProjectSourceOptions };

type ProjectDetailsViewProps = {
  sources: SourceConversation[];
  sourceIds?: string[];
  project?: StudioMdxProject;
  onSave: (details: ProjectDetails, generation?: Generation) => Promise<void>;
  onCancel: () => void;
};

const creationModes = [
  { value: "blank", title: "空白项目", description: null, icon: FilePlus2 },
  { value: "sources", title: "从素材生成", description: "将会话拆成目录和页面", icon: Sparkles }
] as const;

export function ProjectDetailsView({ sources, sourceIds, project, onSave, onCancel }: ProjectDetailsViewProps) {
  const [title, setTitle] = useState(() => project?.title || (sourceIds?.length === 1
    ? sources.find((source) => source.id === sourceIds[0])?.document.title || ""
    : ""));
  const [description, setDescription] = useState(project?.description || "");
  const [mode, setMode] = useState<"blank" | "sources">(sourceIds?.length ? "sources" : "blank");
  const [logoFile, setLogoFile] = useState<File | null>();
  const [previewUrl, setPreviewUrl] = useState<string>();
  const [logoError, setLogoError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [preparingLogo, setPreparingLogo] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const selection = useProjectSourceSelection(sources, sourceIds || []);
  const fromSources = !project && mode === "sources";
  const canSave = Boolean(title.trim()) && (!fromSources || selection.selectedSources.length > 0);

  useEffect(() => {
    if (!logoFile) {
      setPreviewUrl(undefined);
      return;
    }
    const url = URL.createObjectURL(logoFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [logoFile]);

  async function selectLogo(file: File) {
    setPreparingLogo(true);
    setLogoError("");
    try {
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
        throw new Error("项目图标仅支持 PNG、JPEG 或 WebP 图片。");
      }
      if (file.size > 4 * 1024 * 1024) {
        throw new Error("图标文件请小于 4 MB。");
      }
      const url = URL.createObjectURL(file);
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
      } catch {
        throw new Error("无法读取这张图片。");
      } finally {
        URL.revokeObjectURL(url);
      }
      setLogoFile(file);
    } catch (reason) {
      setLogoError(reason instanceof Error ? reason.message : "无法读取这张图片。");
    } finally {
      setPreparingLogo(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || savingRef.current || preparingLogo) return;
    savingRef.current = true;
    setSaving(true);
    setSubmitError("");
    try {
      let logo = project?.logo;
      let logoPath = project?.logoPath;
      if (logoFile) {
        const uploaded = await uploadProjectLogo(logoFile);
        logo = uploaded.logo;
        logoPath = uploaded.logoPath;
      } else if (logoFile === null) {
        logo = undefined;
        logoPath = undefined;
      }
      const details = { title: title.trim(), description: description.trim() || undefined, logo, logoPath };
      const { selectedSources, strategy } = selection;
      await onSave(details, fromSources ? { sources: selectedSources, options: { strategy } } : undefined);
    } catch (reason) {
      setSubmitError(reason instanceof Error ? reason.message : "无法保存项目。");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="studio-scroll-region min-h-0 flex-1 overflow-y-auto bg-background px-4 pb-10 sm:px-8">
      <div aria-hidden="true" className="wails-drag-bar -mx-4 h-6 sm:-mx-8" />
      <div className="mx-auto flex max-w-(--studio-form-width) flex-col gap-6">
        <header className="wails-drag-bar flex items-center gap-2">
          <Button variant="ghost" size="icon" aria-label="返回" disabled={saving} onClick={onCancel}>
            <ArrowLeft aria-hidden="true" />
          </Button>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{project ? "项目资料" : "新建项目"}</h1>
        </header>

        <form className="flex flex-col gap-7" onSubmit={submit}>
          {!project && (
            <fieldset className="flex flex-col gap-3" disabled={saving}>
              <legend className="mb-2 text-sm font-medium">创建方式</legend>
              <RadioGroup
                aria-label="创建方式"
                value={mode}
                onValueChange={(value) => {
                  if (value === "blank" || value === "sources") setMode(value);
                }}
                className="grid-cols-1 gap-3 sm:grid-cols-2"
              >
                {creationModes.map(({ value, title: name, description: hint, icon: Icon }) => (
                  <label
                    key={value}
                    htmlFor={"create-project-" + value}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 rounded-xl border p-3.5 transition-colors hover:bg-muted/50",
                      mode === value ? "border-ring bg-muted/50" : "border-border"
                    )}
                  >
                    <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="text-sm font-medium">{name}</span>
                      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
                    </span>
                    <RadioGroupItem id={"create-project-" + value} value={value} aria-label={name} />
                  </label>
                ))}
              </RadioGroup>
              {fromSources && (sources.length ? <ProjectSourcePicker selection={selection} /> : (
                <p role="status" className="text-sm text-muted-foreground">导入会话后，即可从素材创建项目。</p>
              ))}
            </fieldset>
          )}

          <fieldset disabled={saving} className="flex flex-col gap-4">
            {!project && <legend className="mb-2 text-sm font-medium">项目资料</legend>}
            <div className="flex flex-wrap items-center gap-3">
              <ProjectMark
                title={title}
                logo={logoFile === undefined ? project?.logo : undefined}
                logoPath={logoFile === undefined ? project?.logoPath : undefined}
                previewUrl={previewUrl}
                className="size-14 rounded-xl text-xl"
              />
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-1">
                  <Button type="button" variant="outline" size="sm" disabled={preparingLogo} onClick={() => fileInput.current?.click()}>
                    {preparingLogo ? "正在读取…" : (logoFile || (logoFile === undefined && project?.logo)) ? "更换 Logo" : "上传 Logo"}
                  </Button>
                  {(logoFile || (logoFile === undefined && project?.logo)) && (
                    <Button type="button" variant="ghost" size="sm" disabled={preparingLogo} onClick={() => {
                      setLogoFile(null);
                      setLogoError("");
                    }}>移除</Button>
                  )}
                </div>
                <span className="text-xs text-muted-foreground">PNG、JPEG 或 WebP，最大 2 MB</span>
              </div>
              <input
                ref={fileInput}
                hidden
                type="file"
                aria-label="选择项目 Logo"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void selectLogo(file);
                }}
              />
            </div>
            {logoError && <p role="alert" className="text-sm text-destructive">{logoError}</p>}
            <div className="flex flex-col gap-2">
              <label htmlFor="project-details-title" className="text-sm font-medium">项目名称</label>
              <Input id="project-details-title" required value={title} onChange={(event) => setTitle(event.target.value)} />
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor="project-details-description" className="text-sm font-medium">
                项目简介 <span className="font-normal text-muted-foreground">（选填）</span>
              </label>
              <Textarea id="project-details-description" rows={3} value={description} onChange={(event) => setDescription(event.target.value)} />
            </div>
          </fieldset>

          {submitError && <p role="alert" className="text-sm text-destructive">{submitError}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={saving} onClick={onCancel}>取消</Button>
            <Button type="submit" disabled={saving || preparingLogo || !canSave}>
              {project ? (saving ? "保存中…" : "保存修改") : (saving ? "创建中…" : "创建项目")}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
