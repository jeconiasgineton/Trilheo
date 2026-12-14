import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createOrganizationWithOwner } from "@/lib/modules/auth/service";
import * as workspace from "@/lib/modules/workspace/service";
import * as innovation from "@/lib/modules/innovation/service";
import * as bc from "@/lib/modules/business-case/service";
import { createTask, updateTask } from "@/lib/modules/task/service";
import {
  ApiError,
  authenticateApiKey,
  createApiKey,
  createTaskForApi,
  listBusinessCasesForApi,
  listTasksForApi,
  revokeApiKey,
} from "@/lib/modules/api/service";
import { hashApiKey } from "@/lib/modules/api/keys";
import {
  createWebhookEndpoint,
  dispatchPendingDeliveries,
  redeliverWebhookDelivery,
  setWebhookEndpointActive,
  WebhookError,
  type FetchLike,
} from "@/lib/modules/webhook/service";
import { verifySignature } from "@/lib/modules/webhook/signature";

/**
 * Fase 11 (API pública e webhooks), contra o banco real. Nenhuma chamada sai
 * para a rede: o envio usa um fetch falso injetado.
 */
describe("API pública e webhooks (integração)", () => {
  const suffix = Date.now();
  let orgA: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let orgB: Awaited<ReturnType<typeof createOrganizationWithOwner>>;
  let listA: string;
  let listB: string;
  let ideaA: string;
  let approverA: string;
  let folderA: string;
  let boardA: string;
  let stageIds: Record<string, string>;

  const oa = () => orgA.organization.id;
  const ob = () => orgB.organization.id;

  /** Fetch falso: registra cada chamada e responde com o status pedido. */
  function fakeFetch(status: number) {
    const calls: { url: string; init: RequestInit }[] = [];
    const impl: FetchLike = async (url, init) => {
      calls.push({ url, init });
      return new Response(null, { status });
    };
    return { calls, impl };
  }

  beforeAll(async () => {
    orgA = await createOrganizationWithOwner({
      organizationName: `Api A ${suffix}`,
      name: "Owner A",
      email: `api-a-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    orgB = await createOrganizationWithOwner({
      organizationName: `Api B ${suffix}`,
      name: "Owner B",
      email: `api-b-${suffix}@test.local`,
      password: "senhaSegura123",
    });
    approverA = orgA.user.id;

    const wsA = await workspace.createWorkspace(oa(), { name: "WS" });
    const spA = await workspace.createSpace(oa(), { workspaceId: wsA.id, name: "Sp" });
    folderA = (await workspace.createFolder(oa(), { spaceId: spA.id, name: "F" })).id;
    listA = (await workspace.createWorkflowInFolder(oa(), { folderId: folderA, name: "Lista A" })).id;

    const wsB = await workspace.createWorkspace(ob(), { name: "WS" });
    const spB = await workspace.createSpace(ob(), { workspaceId: wsB.id, name: "Sp" });
    const folderB = (await workspace.createFolder(ob(), { spaceId: spB.id, name: "F" })).id;
    listB = (await workspace.createWorkflowInFolder(ob(), { folderId: folderB, name: "Lista B" })).id;

    const pipeline = await innovation.createPipeline(oa(), { name: "Pipe" });
    boardA = (await innovation.createBoard(oa(), { name: "Board A", pipelineId: pipeline.id })).id;
    const { columns } = await innovation.listIdeasByStage(oa(), boardA);
    stageIds = Object.fromEntries(columns.map((c) => [c.stage.stageType, c.stage.id]));
    ideaA = (await innovation.createIdea(oa(), orgA.user.id, { boardId: boardA, title: "Ideia A" })).id;
  }, 60000);

  afterAll(async () => {
    await db.organization.deleteMany({ where: { id: { in: [oa(), ob()] } } });
    await db.user.deleteMany({
      where: { email: { in: [`api-a-${suffix}@test.local`, `api-b-${suffix}@test.local`] } },
    });
  });

  describe("chaves de API", () => {
    it("guarda só o hash da chave e a devolve uma única vez", async () => {
      const created = await createApiKey(oa(), approverA, { name: "Leitura", scope: "READ" });
      const row = await db.apiKey.findUniqueOrThrow({ where: { id: created.id } });
      expect(row.keyHash).toBe(hashApiKey(created.key));
      expect(JSON.stringify(row)).not.toContain(created.key);
      expect(created.key.startsWith("trk_")).toBe(true);
    });

    it("escopo READ lê, mas não cria (403)", async () => {
      const key = await createApiKey(oa(), approverA, { name: "Só leitura", scope: "READ" });
      const auth = await authenticateApiKey(key.key, "GET");
      expect(auth.organizationId).toBe(oa());
      await expect(authenticateApiKey(key.key, "POST")).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it("token desconhecido e chave revogada retornam 401", async () => {
      await expect(authenticateApiKey("trk_nao_existe", "GET")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      await expect(authenticateApiKey(null, "GET")).rejects.toMatchObject({ code: "UNAUTHORIZED" });

      const key = await createApiKey(oa(), approverA, { name: "Revogável", scope: "WRITE" });
      await authenticateApiKey(key.key, "GET");
      await revokeApiKey(oa(), key.id);
      await expect(authenticateApiKey(key.key, "GET")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    });

    it("limita a 60 requisições por minuto e libera na janela seguinte", async () => {
      const key = await createApiKey(oa(), approverA, { name: "Limite", scope: "READ" });
      const start = new Date(Math.floor(Date.now() / 60_000) * 60_000 + 1000);
      for (let i = 0; i < 60; i++) {
        await authenticateApiKey(key.key, "GET", start);
      }
      await expect(authenticateApiKey(key.key, "GET", start)).rejects.toMatchObject({ code: "RATE_LIMITED" });
      await expect(
        authenticateApiKey(key.key, "GET", new Date(start.getTime() + 60_000)),
      ).resolves.toBeDefined();
    });

    it("isolamento: a chave da organização A não lê listas da organização B", async () => {
      await expect(listTasksForApi(oa(), listB)).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(listTasksForApi(ob(), listA)).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    it("criação pela API valida o corpo e cria na lista certa", async () => {
      await expect(createTaskForApi(oa(), { title: "" })).rejects.toBeInstanceOf(ApiError);
      const task = await createTaskForApi(oa(), { workflowId: listA, title: "Criada pela API" });
      expect(task.organizationId).toBe(oa());
      const listed = await listTasksForApi(oa(), listA);
      expect(listed.map((t) => t.title)).toContain("Criada pela API");
    });

    it("business cases da API só listam a própria organização", async () => {
      const cases = await listBusinessCasesForApi(ob());
      expect(cases.every((c) => c.id !== undefined)).toBe(true);
      const created = await bc.createBusinessCase(oa(), orgA.user.id, {
        ideaId: ideaA,
        title: "BC da API",
        capex: 1000,
        opexMonthly: 10,
        benefitMonthly: 100,
        horizonMonths: 12,
      });
      expect((await listBusinessCasesForApi(oa())).map((c) => c.id)).toContain(created.id);
      expect((await listBusinessCasesForApi(ob())).map((c) => c.id)).not.toContain(created.id);
    });
  });

  describe("endpoints de webhook", () => {
    it("recusa URL insegura, eventos inválidos e aceita um endereço HTTPS público", async () => {
      await expect(
        createWebhookEndpoint(oa(), approverA, { url: "http://exemplo.com/h", events: ["task.created"] }),
      ).rejects.toMatchObject({ code: "INVALID_URL" });
      await expect(
        createWebhookEndpoint(oa(), approverA, { url: "https://10.0.0.5/h", events: ["task.created"] }),
      ).rejects.toMatchObject({ code: "INVALID_URL" });
      await expect(
        createWebhookEndpoint(oa(), approverA, { url: "https://exemplo.com/h", events: ["evento.inexistente"] }),
      ).rejects.toMatchObject({ code: "INVALID_EVENTS" });
      await expect(
        createWebhookEndpoint(oa(), approverA, { url: "https://exemplo.com/h", events: [] }),
      ).rejects.toBeInstanceOf(WebhookError);

      const ok = await createWebhookEndpoint(oa(), approverA, {
        url: "https://exemplo.com/h",
        events: ["task.created"],
      });
      expect(ok.secret.startsWith("whsec_")).toBe(true);
    });

    it("tarefa criada gera entrega assinada só para o endpoint da organização certa", async () => {
      const mine = await createWebhookEndpoint(oa(), approverA, {
        url: `https://a-${suffix}.exemplo.com/hook`,
        events: ["task.created"],
      });
      const theirs = await createWebhookEndpoint(ob(), null, {
        url: `https://b-${suffix}.exemplo.com/hook`,
        events: ["task.created"],
      });

      const task = await createTask(oa(), { workflowId: listA, title: "Evento assinado" });

      const { calls, impl } = fakeFetch(200);
      const result = await dispatchPendingDeliveries({ organizationId: oa(), fetchImpl: impl });
      expect(result.succeeded).toBeGreaterThanOrEqual(1);
      const mineCalls = calls.filter((c) => c.url === mine.url);
      expect(calls.some((c) => c.url === theirs.url)).toBe(false);
      expect(mineCalls).toHaveLength(1);

      const init = mineCalls[0].init;
      const body = String(init.body);
      const payload = JSON.parse(body);
      expect(payload.event).toBe("task.created");
      expect(payload.data.taskId).toBe(task.id);
      const headers = init.headers as Record<string, string>;
      expect(headers["trilheo-event"]).toBe("task.created");
      expect(
        verifySignature(mine.secret, headers["trilheo-signature"], body, Math.floor(Date.now() / 1000)),
      ).toBe(true);
      expect(verifySignature("whsec_outro_segredo", headers["trilheo-signature"], body, Math.floor(Date.now() / 1000))).toBe(false);
      expect(init.redirect).toBe("manual");
    });

    it("concluir tarefa gera task.completed; endpoint pausado não recebe", async () => {
      const paused = await createWebhookEndpoint(oa(), approverA, {
        url: `https://pausado-${suffix}.exemplo.com/hook`,
        events: ["task.completed"],
      });
      await setWebhookEndpointActive(oa(), paused.id, false);

      const task = await createTask(oa(), { workflowId: listA, title: "Para concluir" });
      await updateTask(oa(), task.id, { id: task.id, status: "done" }, approverA);

      const pending = await db.webhookDelivery.findMany({
        where: { organizationId: oa(), event: "task.completed", endpoint: { url: { startsWith: "https://pausado" } } },
      });
      expect(pending).toHaveLength(0);

      const active = await createWebhookEndpoint(oa(), approverA, {
        url: `https://concluida-${suffix}.exemplo.com/hook`,
        events: ["task.completed"],
      });
      const task2 = await createTask(oa(), { workflowId: listA, title: "Concluir de novo" });
      await updateTask(oa(), task2.id, { id: task2.id, status: "done" }, approverA);
      const delivery = await db.webhookDelivery.findFirst({
        where: { endpointId: active.id, event: "task.completed" },
      });
      expect(delivery).not.toBeNull();
      expect(delivery?.payload).toMatchObject({ data: { taskId: task2.id } });
    });

    it("falha HTTP e erro de rede ficam como FAILED; reenvio com sucesso muda para SUCCESS", async () => {
      const endpoint = await createWebhookEndpoint(oa(), approverA, {
        url: `https://falha-${suffix}.exemplo.com/hook`,
        events: ["task.created"],
      });
      await createTask(oa(), { workflowId: listA, title: "Vai falhar" });

      const serverError = fakeFetch(500);
      await dispatchPendingDeliveries({ organizationId: oa(), fetchImpl: serverError.impl });
      const failed = await db.webhookDelivery.findFirstOrThrow({
        where: { endpointId: endpoint.id },
        orderBy: { createdAt: "desc" },
      });
      expect(failed.status).toBe("FAILED");
      expect(failed.responseCode).toBe(500);
      expect(failed.error).toBe("HTTP 500");

      const redirected = await redeliverWebhookDelivery(oa(), failed.id, { fetchImpl: fakeFetch(302).impl });
      expect(redirected).toBe("FAILED");

      const networkDown: FetchLike = async () => {
        throw new Error("ECONNREFUSED");
      };
      const again = await redeliverWebhookDelivery(oa(), failed.id, { fetchImpl: networkDown });
      expect(again).toBe("FAILED");
      const afterNetwork = await db.webhookDelivery.findUniqueOrThrow({ where: { id: failed.id } });
      expect(afterNetwork.error).toContain("ECONNREFUSED");

      const ok = await redeliverWebhookDelivery(oa(), failed.id, { fetchImpl: fakeFetch(204).impl });
      expect(ok).toBe("SUCCESS");
      const done = await db.webhookDelivery.findUniqueOrThrow({ where: { id: failed.id } });
      expect(done.status).toBe("SUCCESS");
      expect(done.error).toBeNull();
    });

    it("só reenvia entrega com falha; outra organização não reenvia a entrega", async () => {
      const ok = await createWebhookEndpoint(oa(), approverA, {
        url: `https://reenvio-${suffix}.exemplo.com/hook`,
        events: ["task.created"],
      });
      await createTask(oa(), { workflowId: listA, title: "Entrega OK" });
      await dispatchPendingDeliveries({ organizationId: oa(), fetchImpl: fakeFetch(200).impl });
      const delivered = await db.webhookDelivery.findFirstOrThrow({
        where: { endpointId: ok.id },
        orderBy: { createdAt: "desc" },
      });
      await expect(redeliverWebhookDelivery(oa(), delivered.id, { fetchImpl: fakeFetch(200).impl })).rejects.toMatchObject({
        code: "INVALID_STATE",
      });
      await expect(redeliverWebhookDelivery(ob(), delivered.id, { fetchImpl: fakeFetch(200).impl })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    });
  });

  describe("eventos de negócio", () => {
    it("mudança de etapa da ideia gera idea.stage_changed", async () => {
      const endpoint = await createWebhookEndpoint(oa(), approverA, {
        url: `https://ideia-${suffix}.exemplo.com/hook`,
        events: ["idea.stage_changed"],
      });
      await innovation.moveIdea(
        oa(),
        ideaA,
        { ideaId: ideaA, targetStageId: stageIds.APPROVED, approve: true },
        approverA,
      );
      const delivery = await db.webhookDelivery.findFirst({ where: { endpointId: endpoint.id } });
      expect(delivery?.event).toBe("idea.stage_changed");
      expect(delivery?.payload).toMatchObject({ data: { ideaId: ideaA, toStageId: stageIds.APPROVED } });
    });

    it("aprovação final do business case gera business_case.approved; benefício gera benefit.recorded", async () => {
      const endpoint = await createWebhookEndpoint(oa(), approverA, {
        url: `https://bc-${suffix}.exemplo.com/hook`,
        events: ["business_case.approved", "benefit.recorded"],
      });
      const created = await bc.createBusinessCase(oa(), orgA.user.id, {
        ideaId: ideaA,
        title: "BC com evento",
        capex: 5000,
        opexMonthly: 100,
        benefitMonthly: 1000,
        horizonMonths: 12,
      });
      await bc.submitBusinessCase(oa(), created.id, orgA.user.id);
      await bc.approveAsGestor(oa(), created.id, approverA, { id: created.id, comment: "ok" });
      await bc.approveAsAdmin(oa(), created.id, approverA, { id: created.id, targetFolderId: folderA });

      const approved = await db.webhookDelivery.findFirst({
        where: { endpointId: endpoint.id, event: "business_case.approved" },
      });
      expect(approved?.payload).toMatchObject({ data: { businessCaseId: created.id } });

      await bc.recordBenefit(oa(), approverA, {
        businessCaseId: created.id,
        period: new Date("2026-02-01").toISOString(),
        actualAmount: 900,
      });
      const benefit = await db.webhookDelivery.findFirst({
        where: { endpointId: endpoint.id, event: "benefit.recorded" },
      });
      expect(benefit?.payload).toMatchObject({ data: { businessCaseId: created.id, period: "2026-02" } });
    });
  });
});
