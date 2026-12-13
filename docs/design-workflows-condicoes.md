# Design: condições compostas (E/OU) nos gatilhos de campo (fase d)

Status: **aprovada e implementada (working tree, ainda não commitada).**
Depende de: fase (b) (automações) e fase (c) (mapa e simulação), ambas em `main`.

## Problema

Hoje um gatilho de campo compara uma única condição. Para "Recusado = sim **e** Doca limpa = não", o gestor
precisa criar duas regras, e cada uma dispara sozinha. Não existe "dispara se qualquer uma das condições
for verdadeira" (OU) nem "dispara se todas forem" (E) dentro de uma mesma regra.

## Proposta

### 1. Uma regra de campo pode ter várias condições do mesmo formulário

- Cada condição tem o mesmo formato de hoje: campo, operador, valor fixo ou campo comparativo.
- A regra tem um conector: **E** (todas) ou **OU** (qualquer uma).
- Todas as condições precisam ser do mesmo formulário e da mesma etapa. Isso mantém o limite atual: a regra avalia
  uma última resposta de um formulário.

### 2. Limites

- Até **5 condições** por regra.
- Um conector só por regra. Não se misturam E e OU na mesma regra. Quem precisa de "A e (B ou C)" cria duas regras.
  Isso evita um editor de expressões com parênteses.

### 3. Compatibilidade

- Regras existentes continuam valendo. A forma de uma condição única (`fieldId`, `op`, `value`, `otherFieldId`)
  é lida como uma lista de uma condição. Nada é reescrito no banco.
- Regras novas gravam `conditions: [...]` e `combinator`. A leitura aceita as duas formas.

### 4. Editor

- O bloco "Campo / Operador / Valor a comparar" passa a se repetir, com "+ condição".
- O conector aparece como "Todas as condições (E)" ou "Qualquer condição (OU)", com um seletor. Com uma só condição, o seletor some.
- O resumo do cartão no mapa mostra as condições: `quando "Recusado" é igual a Sim e "Doca limpa" é igual a Não`.

### 5. Simulação e execução

- A avaliação usa a mesma função nos dois casos: `conditionsMatch(conditions, combinator, answers)`.
- Uma condição de presença ("tem valor") conta como condição normal.
- Para a simulação, cada condição mostra se bateu ou não. Isso ajuda a entender por que a regra disparou ou não.

## Mudanças técnicas

- **Banco:** nenhuma migração. `triggerConfig` é JSON.
- **Pura:** `conditionsMatch` em `automations.ts`, com testes para E, OU, uma condição e presença.
- **Validação (zod + service):** de 1 a 5 condições; mesmo formulário e mesma etapa; cada condição passa nas regras atuais
  (operador permitido para o tipo, valor ou campo comparativo, sem campo repetido de forma inútil).
- **Interface:** o editor e o mapa mudam. Nenhuma rota nova.

## Testes previstos

- Unitário: E com todas verdadeiras e com uma falsa; OU com uma verdadeira e com todas falsas; condição única igual à forma antiga.
- Integração:
  - regra E com duas condições só dispara quando as duas batem;
  - regra OU dispara quando uma bate;
  - regra antiga (forma de condição única) continua disparando;
  - mais de 5 condições, mistura de datas ou campo de outro formulário são recusados;
  - MEMBRO não cria regra; regra de outra organização não é lida.
- Navegador: criar uma regra OU pela interface, ver o resumo no mapa e simular.

## Perguntas abertas

1. **Limite de condições:** proposta de 5. Pode ser mais ou menos?
2. **E/OU misturados na mesma regra:** proposta de não. Quem precisa de "A e (B ou C)" cria duas regras. Se preferir,
   a alternativa é um editor com grupos e parênteses, bem mais complexo.
3. **Condições de formulários diferentes na mesma etapa:** proposta de não nesta fase, pelo mesmo motivo de hoje
   (a regra avalia a última resposta de um formulário). Se for necessário, exige guardar a última resposta de cada formulário e muda a simulação.
