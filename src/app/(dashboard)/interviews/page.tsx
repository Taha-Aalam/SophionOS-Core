"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronRight, FileText } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { z } from "zod/v4";
import { useAuth } from "@/components/providers/auth-provider";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { Report, StartInput } from "../../../../packages/mcp-server/src/interview";

type Summary = StartInput & { id: string; completed_at: string };
type Detail = Summary & Report;

export default function InterviewsPage() {
  const { user } = useAuth();
  const { t, formatDate } = useI18n();
  const params = useSearchParams();
  const id = params.get("id");
  const page = z.coerce.number().int().min(1).max(1000000).catch(1).parse(params.get("page"));
  const history = "/interviews?page=" + page;
  const { data, isPending, isError, refetch } = useQuery<Summary[] | Detail | null>({
    queryKey: ["interview-reports", user?.id, id, page],
    enabled: !!user,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      if (id !== null && !z.uuid().safeParse(id).success) return null;
      const path = id ? "/" + id : "?status=complete&page=" + page;
      const response = await fetch("/api/v1/interview-sessions" + path, { cache: "no-store", signal });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error("Report request failed");
      return (await response.json()).data;
    },
  });

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:p-8">
      {id !== null && (
        <Link href={history} className="flex w-fit items-center gap-2 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4 rtl:rotate-180" />{t("interviews.back")}
        </Link>
      )}
      <h1 className="font-heading text-2xl font-semibold">{t("interviews.title")}</h1>
      {isPending ? <p role="status">{t("common.loading")}</p>
        : isError ? (
          <div role="alert" className="space-y-3">
            <p>{t("interviews.failed")}</p>
            <Button variant="outline" onClick={() => void refetch()}>{t("action.retry")}</Button>
          </div>
        ) : data === null ? <p>{t("interviews.unavailable")}</p>
          : Array.isArray(data) ? (
            <>
              {data.length ? (
                <ul className="divide-y rounded-xl border bg-card">
                  {data.map(item => (
                    <li key={item.id}>
                      <Link className="flex items-center gap-3 rounded-lg p-4 hover:bg-muted focus-visible:outline-primary"
                        href={history + "&id=" + item.id}>
                        <FileText className="size-5 text-muted-foreground" />
                        <span className="flex flex-1 flex-wrap justify-between gap-2 text-sm font-medium">
                          {t(`interviews.${item.kind}`)}
                          <time className="font-normal text-muted-foreground" dateTime={item.completed_at}>{formatDate(item.completed_at)}</time>
                        </span>
                        <ChevronRight className="size-4 rtl:rotate-180" />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : <p>{t(page === 1 ? "interviews.empty" : "interviews.end")}</p>}
              <div className="flex justify-between text-sm underline">
                {page > 1 && <Link href={"/interviews?page=" + (page - 1)}>{t("interviews.newer")}</Link>}
                {data.length === 20 && <Link href={"/interviews?page=" + (page + 1)}>{t("interviews.older")}</Link>}
              </div>
              <Card>
                <CardContent className="space-y-3">
                  <h2 className="font-medium">{t("interviews.instructions")}</h2>
                  <p>{t("interviews.setup")}</p>
                  <p><code>/sophion-interview</code> · <code>/sophion-consult</code></p>
                  <p className="text-muted-foreground">{t("interviews.fallback")}</p>
                  <div className="flex flex-wrap gap-2">
                    <Link className={buttonVariants({ variant: "outline" })} href="/settings/mcp">{t("chrome.mcpServer")}</Link>
                    <Link className={buttonVariants({ variant: "outline" })} href="/settings/ai-access">{t("settings.aiAccess.title")}</Link>
                  </div>
                </CardContent>
              </Card>
            </>
          ) : <ReportDetails report={data} />}
    </div>
  );
}

function ReportDetails({ report }: { report: Detail }) {
  const { t, formatDate } = useI18n();
  const check = report.self_check;
  return (
    <article className="space-y-6 wrap-anywhere">
      <h2 className="text-lg font-semibold">
        {t(`interviews.${report.kind}`)} · <time dateTime={report.completed_at}>{formatDate(report.completed_at)}</time>
      </h2>
      <div className="whitespace-pre-wrap leading-7">{report.final_report}</div>
      <section className="space-y-4 border-t pt-5">
        <h3 className="font-semibold">{t("interviews.checklist")}</h3>
        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          {(["dimensions_covered", "dimensions_skipped", "key_contradictions_probed",
            "user_hesitations_explored", "open_risks", "recommended_focus_areas"] as const).map(field => {
            const value = check[field];
            return (
              <div key={field}>
                <dt className="mb-1 font-medium text-muted-foreground">{t(`interviews.${field}`)}</dt>
                <dd>{typeof value === "number" ? value : !value.length ? t("interviews.none") : (
                  <ul className="list-disc ps-4">
                    {field === "dimensions_covered" || field === "dimensions_skipped"
                      ? check[field].map(topic => <li key={topic}>{t(`interviews.${topic}`)}</li>)
                      : value.map((item, index) => <li key={index}>{item}</li>)}
                  </ul>
                )}</dd>
              </div>
            );
          })}
        </dl>
      </section>
    </article>
  );
}
