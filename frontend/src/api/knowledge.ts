import { request } from "./client";
import type { Language } from "./types";

export type ChunkStrategy = "recursive" | "fixed";
export type DocumentStatus = "uploaded" | "processing" | "indexing" | "indexed" | "failed" | "quarantined";

export interface Chunking {
  strategy: ChunkStrategy;
  size: number;
  overlap: number;
}

export interface KnowledgeBase {
  id: string;
  name: string;
  description: string | null;
  language: Language;
  chunking: Chunking;
  document_count: number;
  created_at: string;
}

export interface KnowledgeBaseInput {
  name: string;
  description?: string | null;
  language?: Language;
  chunking: Chunking;
}

export interface KnowledgeDocument {
  id: string;
  knowledge_base_id: string;
  filename: string;
  kind: "pdf" | "docx" | "txt";
  mime_type: string;
  size_bytes: number;
  category: string | null;
  status: DocumentStatus;
  version: number;
  chunk_count: number;
  error_reason: string | null;
  error_detail: string | null;
  created_at: string;
  updated_at: string;
}

export interface DocumentPage {
  items: KnowledgeDocument[];
  total: number;
  page: number;
  page_size: number;
}

export interface Chunk {
  id: string;
  chunk_index: number;
  page: number | null;
  section: string | null;
  char_count: number;
  content: string;
}

export interface ChunkPage {
  items: Chunk[];
  total: number;
  page: number;
  page_size: number;
}

export interface DocumentQuery {
  knowledgeBaseId: string;
  status?: DocumentStatus | "";
  q?: string;
  page: number;
  pageSize: number;
}

function qs(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => v !== undefined && v !== "" && search.set(k, String(v)));
  return search.toString();
}

export const knowledgeApi = {
  listBases: () => request<KnowledgeBase[]>("/api/v1/knowledge-bases"),
  createBase: (input: KnowledgeBaseInput) => request<KnowledgeBase>("/api/v1/knowledge-bases", { method: "POST", body: input }),
  updateBase: (id: string, input: Partial<Omit<KnowledgeBaseInput, "language">>) =>
    request<KnowledgeBase>(`/api/v1/knowledge-bases/${id}`, { method: "PATCH", body: input }),
  deleteBase: (id: string, confirm: boolean) =>
    request<void>(`/api/v1/knowledge-bases/${id}${confirm ? "?confirm=true" : ""}`, { method: "DELETE" }),

  listDocuments: (q: DocumentQuery) =>
    request<DocumentPage>(
      `/api/v1/documents?${qs({ knowledge_base_id: q.knowledgeBaseId, status: q.status, q: q.q, page: q.page, page_size: q.pageSize })}`,
    ),

  upload(knowledgeBaseId: string, file: File, category?: string) {
    const form = new FormData();
    form.append("file", file);
    form.append("knowledge_base_id", knowledgeBaseId);
    if (category?.trim()) form.append("category", category.trim());
    return request<KnowledgeDocument>("/api/v1/documents/upload", { method: "POST", body: form });
  },
  replace(id: string, file: File) {
    const form = new FormData();
    form.append("file", file);
    return request<KnowledgeDocument>(`/api/v1/documents/${id}/replace`, { method: "POST", body: form });
  },
  reindex: (id: string) => request<KnowledgeDocument>(`/api/v1/documents/${id}/reindex`, { method: "POST" }),
  approve: (id: string) => request<KnowledgeDocument>(`/api/v1/documents/${id}/approve`, { method: "POST" }),
  remove: (id: string) => request<void>(`/api/v1/documents/${id}`, { method: "DELETE" }),
  chunks: (id: string, page: number, pageSize = 10) =>
    request<ChunkPage>(`/api/v1/documents/${id}/chunks?${qs({ page, page_size: pageSize })}`),
};
