import { describe, expect, it } from "vitest";
import { extractMentionTokens, matchMentionedMembers, type MentionMember } from "./mentions";

const members: MentionMember[] = [
  { id: "b", name: "Bruno Lima", email: "bruno@x.test" },
  { id: "a1", name: "Ana Souza", email: "ana.souza@x.test" },
  { id: "a2", name: "Ana Lima", email: "ana.lima@x.test" },
  { id: "c", name: "Carla Dias", email: "carla@x.test" },
];

describe("extractMentionTokens", () => {
  it("encontra menções no início, no meio e entre pontuação", () => {
    expect(extractMentionTokens("oi @Bruno, veja (@Carla) e @ana.souza")).toEqual([
      "bruno",
      "carla",
      "ana.souza",
    ]);
  });

  it("não confunde e-mail com menção", () => {
    expect(extractMentionTokens("fale com bruno@x.test")).toEqual([]);
  });

  it("remove pontuação final e normaliza acentos e maiúsculas", () => {
    expect(extractMentionTokens("obrigado @JOÃO.")).toEqual(["joao"]);
  });

  it("texto sem menção devolve lista vazia; repetições contam uma vez", () => {
    expect(extractMentionTokens("sem menção aqui")).toEqual([]);
    expect(extractMentionTokens("@bruno @Bruno")).toEqual(["bruno"]);
  });
});

describe("matchMentionedMembers", () => {
  it("casa pelo primeiro nome quando ele é único", () => {
    expect(matchMentionedMembers(["bruno"], members)).toEqual(["b"]);
  });

  it("primeiro nome repetido (Ana) não notifica ninguém", () => {
    expect(matchMentionedMembers(["ana"], members)).toEqual([]);
  });

  it("nome completo com ponto resolve a Ana certa", () => {
    expect(matchMentionedMembers(["ana.souza"], members)).toEqual(["a1"]);
  });

  it("usuário do e-mail também resolve", () => {
    expect(matchMentionedMembers(["carla"], members)).toEqual(["c"]);
  });

  it("token que não é membro não retorna ninguém", () => {
    expect(matchMentionedMembers(["ninguem"], members)).toEqual([]);
  });

  it("sem tokens não retorna ninguém", () => {
    expect(matchMentionedMembers([], members)).toEqual([]);
  });
});
