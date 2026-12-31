import { prisma } from '../db';
import { TABLE_ENTITY_TYPES, TABLE_FIELD_DEFINITIONS, TABLE_DOCUMENTS, TABLE_DOCUMENT_ENTITIES } from '../constants';
import { writeWithRecovery } from '../recovery/intent';
import { executeSchemaWrite } from '../schema/write';
import { executeDocumentWrite } from '../documents/write';
import { getDocumentEntityContexts } from '../documents/read';
import { addFreeDataToDocument, listDocumentRecords } from '../documents/parse';
import { extractAndWrite } from './extract-write';

// 聊天指令（T-020）：/all 全數據總覽、/create 建立數據類型、/add 加入數據。
// 指令係確定性路徑（/all 完全唔經 AI）；/add 經 extractor 管線（withRecovery）。
// 建立類型同欄位全部行正規 schema 恢復路徑（actor=user）。

export interface CommandResult {
  handled: boolean;
  kind: 'command';
  text: string;
}

const MAX_NAMES_PER_TYPE = 20;

/** slug 化：ASCII 轉小寫、非字母數字轉 -；全中文名時自動生成 */
function slugify(name: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (ascii) return ascii;
  return `type-${Date.now().toString(36).slice(-6)}`;
}

async function listTypesSummary(): Promise<string> {
  const types = await prisma.entityType.findMany({ orderBy: { createdAt: 'asc' } });
  if (types.length === 0) return '平台暫時冇任何數據類型。可以用 /create 建立。';

  // 名稱快取（一查，無 N+1）
  const nameRows = await prisma.fieldValue.findMany({
    select: { entityTypeId: true, entityId: true, valueText: true, field: { select: { slug: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const namesByType = new Map<string, Map<string, string>>();
  for (const r of nameRows) {
    if (r.field.slug !== 'name' || !r.valueText) continue;
    const m = namesByType.get(r.entityTypeId) ?? new Map<string, string>();
    if (!m.has(r.entityId)) m.set(r.entityId, r.valueText);
    namesByType.set(r.entityTypeId, m);
  }

  const describe = (t: { id: string; name: string; slug: string }): string => {
    const m = namesByType.get(t.id) ?? new Map<string, string>();
    const list = [...m.values()];
    const suffix =
      list.length > MAX_NAMES_PER_TYPE
        ? `${list.slice(0, MAX_NAMES_PER_TYPE).join('、')}… 共 ${list.length} 個`
        : list.length > 0
          ? list.join('、')
          : '（冇實體）';
    return `${t.name}(${t.slug})：${suffix}`;
  };

  // 階層（T-022）：頂層 → 子類型縮排
  const byParent = new Map<string, typeof types>();
  const roots: typeof types = [];
  for (const t of types) {
    if (t.parentTypeId) {
      byParent.set(t.parentTypeId, [...(byParent.get(t.parentTypeId) ?? []), t]);
    } else {
      roots.push(t);
    }
  }
  const lines: string[] = ['平台資料總覽：'];
  const walk = (list: typeof types, depth: number) => {
    for (const t of list) {
      lines.push(`${'　'.repeat(depth)}· ${describe(t)}`);
      walk(byParent.get(t.id) ?? [], depth + 1);
    }
  };
  walk(roots, 0);
  return lines.join('\n');
}

/** /create <name> [slug] 或 /create <父類型> <name> [slug]：建立類型 + 自動 name 欄位（行恢復路徑） */
async function handleCreate(rest: string, userId: string): Promise<CommandResult> {
  const parts = rest.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return {
      handled: true,
      kind: 'command',
      text: '用法：/create <類型名> [slug]\n或：/create <父類型> <類型名> [slug]（建喺分組下面）\n例：/create 加菲沙共和國 country / /create 加菲沙共和國 食物 food',
    };
  }

  let parentTypeId: string | undefined;
  let name: string;
  let slug: string;
  if (parts.length === 1) {
    name = parts[0]!;
    slug = slugify(name);
  } else if (parts.length === 2) {
    name = parts[0]!;
    slug = parts[1]!;
  } else {
    // 三 token：父類型 + 名 + slug
    const parent = await prisma.entityType.findFirst({
      where: { OR: [{ slug: parts[0]! }, { name: parts[0]! }] },
    });
    if (!parent) {
      return { handled: true, kind: 'command', text: `搵唔到父類型「${parts[0]}」，先 /create 建立佢。` };
    }
    parentTypeId = parent.id;
    name = parts[1]!;
    slug = parts[2] ?? slugify(name);
  }

  const typeResult = await writeWithRecovery({
    tableName: TABLE_ENTITY_TYPES,
    action: 'INSERT',
    payload: { name, slug, ...(parentTypeId ? { parentTypeId } : {}) },
    ctx: { userId, actorType: 'user' },
    execute: (tx, p, c) => executeSchemaWrite(tx, p, c, 'entity_types', 'INSERT'),
  });
  if (!typeResult.ok) {
    return { handled: true, kind: 'command', text: `建立類型失敗：${typeResult.errorCode ?? typeResult.errorMessage ?? '未知'}` };
  }
  const type = await prisma.entityType.findUnique({ where: { slug } });
  if (!type) {
    return { handled: true, kind: 'command', text: '建立類型失敗：搵唔返建立嘅類型' };
  }
  const fieldResult = await writeWithRecovery({
    tableName: TABLE_FIELD_DEFINITIONS,
    action: 'INSERT',
    payload: { entityTypeId: type.id, name: '名稱', slug: 'name', dataType: 'text', isRequired: true, sortOrder: 0 },
    ctx: { userId, actorType: 'user' },
    execute: (tx, p, c) => executeSchemaWrite(tx, p, c, 'field_definitions', 'INSERT'),
  });
  if (!fieldResult.ok) {
    return { handled: true, kind: 'command', text: `類型「${name}」已建立，但 name 欄位建立失敗：${fieldResult.errorCode ?? '未知'}` };
  }
  return {
    handled: true,
    kind: 'command',
    text: `已建立數據類型「${name}」（slug: ${slug}），並自動掛載必填欄位「名稱」.\n可以 /add ${slug} 加入數據。`,
  };
}

/** /add [類型] <數據>：第一個 token 係已知類型名/slug 就強制指定；否則 AI 自動判斷 */
async function handleAdd(rest: string, userId: string): Promise<CommandResult> {
  const text = rest.trim();
  if (!text) {
    return { handled: true, kind: 'command', text: '用法：/add <數據> 或 /add <類型> <數據>\n例：/add 水果 橙，西瓜' };
  }

  // 第一個 token 係已知類型名/slug？
  const tokens = text.split(/\s+/);
  const maybeType = tokens[0] ?? '';
  const known = await prisma.entityType.findFirst({
    where: { OR: [{ slug: maybeType }, { name: maybeType }] },
  });

  let dataText = text;
  let forcedSlug: string | undefined;
  if (known) {
    forcedSlug = known.slug;
    dataText = tokens.slice(1).join(' ').trim() || text;
  }

  const result = await extractAndWrite({ text: dataText, userId, entityTypeSlug: forcedSlug });
  if (!result.ok) {
    const reasonText: Record<string, string> = {
      NO_ENTITY_TYPE: 'AI 未能識別實體類型，試下 /add <類型> <數據> 指定類型。',
      UNKNOWN_ENTITY_TYPE: '指定嘅實體類型唔存在。',
      NO_VALID_FIELDS: 'AI 抽到欄位但全部唔過驗證。',
      PARTIAL_WRITE_FAILED: '部分寫入失敗（可經恢復日誌重放）。',
    };
    return { handled: true, kind: 'command', text: reasonText[result.reason ?? ''] ?? `加入失敗：${result.reason}` };
  }

  // 攞返新建立實體嘅名稱（確定性查詢，唔經 AI）
  const names = await prisma.fieldValue.findMany({
    where: { entityId: { in: result.entityIds ?? [] }, field: { slug: 'name' } },
    select: { valueText: true },
  });
  const nameList = names.map((n) => n.valueText).filter(Boolean).join('、');
  const skipped =
    (result.skippedFields ?? []).length > 0
      ? `\n跳過：${result.skippedFields!.map((s) => `${s.fieldSlug}（${s.reason}）`).join('、')}`
      : '';
  if ((result.entityIds?.length ?? 0) === 0) {
    return { handled: true, kind: 'command', text: `冇新加入（${result.skippedFields?.length ?? 0} 項已存在）${skipped}` };
  }
  return {
    handled: true,
    kind: 'command',
    text: `已加入「${result.entityTypeSlug ?? ''}」${result.entityIds?.length ?? 0} 個實體：${nameList}${skipped}`,
  };
}

/** /move <類型> <父類型名或slug|頂層>：移動類型到分組下 / 移回頂層（行恢復路徑） */
async function handleMove(rest: string, userId: string): Promise<CommandResult> {
  const parts = rest.trim().split(/\s+/).filter(Boolean);
  if (parts.length !== 2) {
    return {
      handled: true,
      kind: 'command',
      text: '用法：/move <類型名或slug> <父類型名或slug>\n移回頂層：/move <類型> 頂層',
    };
  }
  const [targetRef, destRef] = parts as [string, string];
  const target = await prisma.entityType.findFirst({
    where: { OR: [{ slug: targetRef }, { name: targetRef }] },
  });
  if (!target) {
    return { handled: true, kind: 'command', text: `搵唔到類型「${targetRef}」。` };
  }

  let parentTypeId: string | null | undefined;
  if (destRef === '頂層') {
    parentTypeId = null;
  } else {
    const dest = await prisma.entityType.findFirst({
      where: { OR: [{ slug: destRef }, { name: destRef }] },
    });
    if (!dest) {
      return { handled: true, kind: 'command', text: `搵唔到目標分組「${destRef}」。` };
    }
    if (dest.id === target.id) {
      return { handled: true, kind: 'command', text: '唔可以將類型移入自己。' };
    }
    parentTypeId = dest.id;
  }

  const result = await writeWithRecovery({
    tableName: TABLE_ENTITY_TYPES,
    action: 'UPDATE',
    payload: { id: target.id, parentTypeId },
    beforeSnapshot: { parentTypeId: target.parentTypeId },
    ctx: { userId, actorType: 'user' },
    execute: (tx, p, c) => executeSchemaWrite(tx, p, c, 'entity_types', 'UPDATE'),
  });
  if (!result.ok) {
    return { handled: true, kind: 'command', text: `移動失敗：${result.errorCode ?? result.errorMessage ?? '未知'}` };
  }
  const destText = destRef === '頂層' ? '頂層' : `「${destRef}」下面`;
  return { handled: true, kind: 'command', text: `已將「${target.name}」移到${destText}。` };
}

/** /slug <類型> <新slug> 或 /slug <類型>.<欄位> <新slug>：改 slug（行恢復路徑） */
async function handleSlug(rest: string, userId: string): Promise<CommandResult> {
  const parts = rest.trim().split(/\s+/).filter(Boolean);
  if (parts.length !== 2) {
    return {
      handled: true,
      kind: 'command',
      text: '用法：/slug <類型名或slug> <新slug>\n或：/slug <類型>.<欄位名或slug> <新slug>',
    };
  }
  const [target, newSlug] = parts as [string, string];
  if (!/^[a-z0-9-]+$/.test(newSlug)) {
    return { handled: true, kind: 'command', text: '新 slug 只可以小寫英數與 -（例如 book-v2）。' };
  }

  const [typeRef, fieldRef] = target.split('.');
  const type = await prisma.entityType.findFirst({
    where: { OR: [{ slug: typeRef ?? '' }, { name: typeRef ?? '' }] },
  });
  if (!type) {
    return { handled: true, kind: 'command', text: `搵唔到數據類型「${typeRef}」。` };
  }

  if (!fieldRef) {
    // 改類型 slug
    const result = await writeWithRecovery({
      tableName: TABLE_ENTITY_TYPES,
      action: 'UPDATE',
      payload: { id: type.id, slug: newSlug },
      beforeSnapshot: { slug: type.slug },
      ctx: { userId, actorType: 'user' },
      execute: (tx, p, c) => executeSchemaWrite(tx, p, c, 'entity_types', 'UPDATE'),
    });
    if (!result.ok) {
      return {
        handled: true,
        kind: 'command',
        text: result.errorCode === 'CONFLICT' || result.errorCode === 'P2002' || (result.errorMessage ?? '').includes('unique')
          ? `改 slug 失敗：「${newSlug}」已經有人用咗。`
          : `改 slug 失敗：${result.errorCode ?? result.errorMessage ?? '未知'}`,
      };
    }
    return { handled: true, kind: 'command', text: `已將「${type.name}」嘅 slug 改為「${newSlug}」。` };
  }

  // 改欄位 slug
  const field = await prisma.fieldDefinition.findFirst({
    where: { entityTypeId: type.id, OR: [{ slug: fieldRef }, { name: fieldRef }] },
  });
  if (!field) {
    return { handled: true, kind: 'command', text: `喺「${type.name}」搵唔到欄位「${fieldRef}」。` };
  }
  const result = await writeWithRecovery({
    tableName: TABLE_FIELD_DEFINITIONS,
    action: 'UPDATE',
    payload: { id: field.id, slug: newSlug },
    beforeSnapshot: { slug: field.slug },
    ctx: { userId, actorType: 'user' },
    execute: (tx, p, c) => executeSchemaWrite(tx, p, c, 'field_definitions', 'UPDATE'),
  });
  if (!result.ok) {
    return {
      handled: true,
      kind: 'command',
      text: result.errorCode === 'CONFLICT' || result.errorCode === 'P2002' || (result.errorMessage ?? '').includes('unique')
        ? `改 slug 失敗：「${newSlug}」已經有人用咗。`
        : `改 slug 失敗：${result.errorCode ?? result.errorMessage ?? '未知'}`,
    };
  }
  return { handled: true, kind: 'command', text: `已將欄位「${field.name}」嘅 slug 改為「${newSlug}」。` };
}

/** 建立文件（/doc new 同自然語言「建立文件 X」共用；行恢復路徑） */
export async function createDocument(title: string, userId: string): Promise<CommandResult> {
  const result = await writeWithRecovery({
    tableName: TABLE_DOCUMENTS,
    action: 'INSERT',
    payload: { title },
    ctx: { userId, actorType: 'user' },
    execute: (tx, p, c) => executeDocumentWrite(tx, p, c, 'documents', 'INSERT'),
  });
  if (!result.ok) {
    return { handled: true, kind: 'command', text: `建立文件失敗：${result.errorCode ?? result.errorMessage ?? '未知'}` };
  }
  return {
    handled: true,
    kind: 'command',
    text: `已建立文件《${title}》。\n文件係「題目 + 範圍 + 歸納數據」嘅容器（導航欄「文件」可以睇到）；要加入內容用「/doc scope ${title} | 範圍」同「/doc add ${title} | 關鍵字」。`,
  };
}

/** /doc 文件系統指令（T-023）：list / new / scope / add / view / remove */
async function handleDoc(rest: string, userId: string): Promise<CommandResult> {
  const text = rest.trim();
  const sub = text.split(/\s+/)[0] ?? '';
  const args = text.slice(sub.length).trim();

  async function resolveDoc(title: string) {
    return prisma.document.findFirst({
      where: { title },
      orderBy: { createdAt: 'desc' },
    });
  }

  if (!sub || sub === 'list') {
    const docs = await prisma.document.findMany({ orderBy: { createdAt: 'desc' } });
    if (docs.length === 0) {
      return { handled: true, kind: 'command', text: '暫時冇文件。可以 /doc new <題目> 建立。' };
    }
    const counts = await prisma.documentEntity.groupBy({ by: ['documentId'], _count: { _all: true } });
    const countMap = new Map(counts.map((c) => [c.documentId, c._count._all]));
    return {
      handled: true,
      kind: 'command',
      text: ['文件列表：', ...docs.map((d) => `· 《${d.title}》——${countMap.get(d.id) ?? 0} 筆關聯數據${d.scope ? '（有範圍）' : ''}`)].join('\n'),
    };
  }

  if (sub === 'new') {
    if (!args) return { handled: true, kind: 'command', text: '用法：/doc new <題目>' };
    return createDocument(args, userId);
  }

  if (sub === 'scope') {
    const sep = args.indexOf('|');
    if (sep === -1) return { handled: true, kind: 'command', text: '用法：/doc scope <題目> | <範圍內容>' };
    const title = args.slice(0, sep).trim();
    const scope = args.slice(sep + 1).trim();
    if (!title || !scope) return { handled: true, kind: 'command', text: '用法：/doc scope <題目> | <範圍內容>' };
    const doc = await resolveDoc(title);
    if (!doc) return { handled: true, kind: 'command', text: `搵唔到文件《${title}》。` };
    const result = await writeWithRecovery({
      tableName: TABLE_DOCUMENTS,
      action: 'UPDATE',
      payload: { id: doc.id, scope },
      beforeSnapshot: { scope: doc.scope },
      ctx: { userId, actorType: 'user' },
      execute: (tx, p, c) => executeDocumentWrite(tx, p, c, 'documents', 'UPDATE'),
    });
    if (!result.ok) return { handled: true, kind: 'command', text: `設定範圍失敗：${result.errorCode ?? '未知'}` };
    return { handled: true, kind: 'command', text: `已更新《${title}》嘅範圍。` };
  }

  if (sub === 'add') {
    const sep = args.indexOf('|');
    const title = sep === -1 ? args : args.slice(0, sep).trim();
    const keyword = sep === -1 ? '' : args.slice(sep + 1).trim();
    if (!title || !keyword) return { handled: true, kind: 'command', text: '用法：/doc add <題目> | <實體關鍵字>' };
    const doc = await resolveDoc(title);
    if (!doc) return { handled: true, kind: 'command', text: `搵唔到文件《${title}》。` };
    // 搵 name 值包含關鍵字嘅實體
    const rows = await prisma.fieldValue.findMany({
      where: { field: { slug: 'name' }, valueText: { contains: keyword, mode: 'insensitive' } },
      select: { entityId: true },
      distinct: ['entityId'],
      take: 50,
    });
    if (rows.length === 0) {
      return { handled: true, kind: 'command', text: `搵唔到名稱包含「${keyword}」嘅實體。` };
    }
    let added = 0;
    for (const r of rows) {
      const result = await writeWithRecovery({
        tableName: TABLE_DOCUMENT_ENTITIES,
        action: 'INSERT',
        payload: { documentId: doc.id, entityId: r.entityId },
        ctx: { userId, actorType: 'user' },
        execute: (tx, p, c) => executeDocumentWrite(tx, p, c, 'document_entities', 'INSERT'),
      });
      if (result.ok) added += 1;
    }
    return { handled: true, kind: 'command', text: `已將 ${added} 個實體歸納入《${title}》。` };
  }

  if (sub === 'view') {
    if (!args) return { handled: true, kind: 'command', text: '用法：/doc view <題目>' };
    const doc = await resolveDoc(args);
    if (!doc) return { handled: true, kind: 'command', text: `搵唔到文件《${args}》。` };
    const contexts = await getDocumentEntityContexts(doc.id);
    const records = await listDocumentRecords(doc.id);
    const lines = [`《${doc.title}》`, doc.scope ? `範圍：${doc.scope}` : '範圍：（未設定）'];
    if (records.length > 0) {
      lines.push(`自由數據（${records.length} 組）：`);
      for (const r of records) {
        lines.push(...r.data.map((p) => `· ${p.key}：${p.value}`));
      }
    }
    lines.push(`關聯數據（${contexts.length} 筆）：`);
    for (const c of contexts) {
      const name = c.fields.find((f) => f.name === '名稱')?.value ?? c.fields[0]?.value ?? '?';
      lines.push(`· [${c.typeLabel}] ${name}`);
    }
    return { handled: true, kind: 'command', text: lines.join('\n') };
  }

  if (sub === 'data') {
    const sep = args.indexOf('|');
    const title = sep === -1 ? args : args.slice(0, sep).trim();
    const content = sep === -1 ? '' : args.slice(sep + 1).trim();
    if (!title || !content) return { handled: true, kind: 'command', text: '用法：/doc data <題目> | <欄位：值 內容>' };
    const doc = await resolveDoc(title);
    if (!doc) return { handled: true, kind: 'command', text: `搵唔到文件《${title}》。` };
    try {
      const result = await addFreeDataToDocument({ documentId: doc.id, text: content, userId });
      if (!result.ok || !result.pairs) {
        return { handled: true, kind: 'command', text: `加入失敗：${result.error ?? '未知'}` };
      }
      const pendingText =
        (result.pending ?? []).length > 0
          ? `\n\n以下欄位喺系統未有對應類型：\n${result.pending!.map((p) => `· ${p.name}（值：${p.value}）`).join('\n')}\n（喺網頁 AI 助手會彈窗問你要唔要建立）`
          : '';
      return {
        handled: true,
        kind: 'command',
        text: `已加入《${title}》嘅自由數據：\n${result.pairs.map((p) => `· ${p.key}：${p.value}`).join('\n')}${pendingText}`,
      };
    } catch {
      return { handled: true, kind: 'command', text: 'AI 暫時無法解析，請稍後再試。' };
    }
  }

  if (sub === 'remove') {
    if (!args) return { handled: true, kind: 'command', text: '用法：/doc remove <題目>' };
    const doc = await resolveDoc(args);
    if (!doc) return { handled: true, kind: 'command', text: `搵唔到文件《${args}》。` };
    const result = await writeWithRecovery({
      tableName: TABLE_DOCUMENTS,
      action: 'DELETE',
      payload: { id: doc.id },
      beforeSnapshot: { title: doc.title },
      ctx: { userId, actorType: 'user' },
      execute: (tx, p, c) => executeDocumentWrite(tx, p, c, 'documents', 'DELETE'),
    });
    if (!result.ok) return { handled: true, kind: 'command', text: `刪除失敗：${result.errorCode ?? '未知'}` };
    return { handled: true, kind: 'command', text: `已刪除文件《${args}》。` };
  }

  return { handled: true, kind: 'command', text: '用法：/doc（list）/ /doc new <題目> / /doc scope <題目> | <範圍> / /doc add <題目> | <關鍵字> / /doc view <題目> / /doc remove <題目>' };
}

/** 指令入口：回傳 null = 唔係指令（交返 AI 對話） */
export async function handleAiCommand(message: string, userId: string): Promise<CommandResult | null> {
  const trimmed = message.trim();
  if (!trimmed.startsWith('/')) return null;

  if (trimmed === '/all' || trimmed.startsWith('/all ')) {
    const rest = trimmed.slice(4).trim();
    if (rest) {
      // /all <類型>：該類型嘅實體
      const known = await prisma.entityType.findFirst({
        where: { OR: [{ slug: rest }, { name: rest }] },
      });
      if (!known) return { handled: true, kind: 'command', text: `搵唔到數據類型「${rest}」。` };
      const rows = await prisma.fieldValue.findMany({
        where: { entityTypeId: known.id },
        select: { entityId: true, valueText: true, field: { select: { slug: true } } },
        orderBy: { createdAt: 'asc' },
      });
      const names = new Map<string, string>();
      for (const r of rows) {
        if (r.field.slug === 'name' && r.valueText && !names.has(r.entityId)) names.set(r.entityId, r.valueText);
      }
      const list = [...names.values()];
      return {
        handled: true,
        kind: 'command',
        text: `${known.name}(${known.slug})：${list.length > 0 ? list.join('、') : '（冇實體）'}`,
      };
    }
    return { handled: true, kind: 'command', text: await listTypesSummary() };
  }

  if (trimmed === '/create' || trimmed.startsWith('/create ')) {
    return handleCreate(trimmed.slice(7).trim(), userId);
  }

  if (trimmed === '/add' || trimmed.startsWith('/add ')) {
    return handleAdd(trimmed.slice(4).trim(), userId);
  }

  if (trimmed === '/slug' || trimmed.startsWith('/slug ')) {
    return handleSlug(trimmed.slice(5).trim(), userId);
  }

  if (trimmed === '/move' || trimmed.startsWith('/move ')) {
    return handleMove(trimmed.slice(5).trim(), userId);
  }

  if (trimmed === '/doc' || trimmed.startsWith('/doc ')) {
    return handleDoc(trimmed.slice(4).trim(), userId);
  }

  return { handled: true, kind: 'command', text: '未知指令。可用：/all、/create、/add、/slug、/move、/doc' };
}
