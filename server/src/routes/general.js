/** 汎用申請 (稟議など)。 */

import { Router } from 'express';
import { handler, requireLogin, qNum, qStr } from '../lib/http.js';
import { BusinessError } from '../lib/errors.js';

export const generalRouter = Router();
generalRouter.use(requireLogin);

generalRouter.get('/', handler(async (req, res) => {
  res.json(await req.ctx.general.search({
    from: qStr(req, 'from'), to: qStr(req, 'to'),
    status: qStr(req, 'status'), requestTypeCode: qStr(req, 'requestTypeCode'),
    applicantUserId: qNum(req, 'applicantUserId'),
    deptCode: qStr(req, 'deptCode'), keyword: qStr(req, 'keyword'),
  }));
}));

generalRouter.get('/inbox', handler(async (req, res) => {
  res.json(await req.ctx.general.getApprovalInbox(req.ctx.user));
}));

generalRouter.get('/:id', handler(async (req, res) => {
  const r = await req.ctx.general.get(Number(req.params.id));
  if (!r) throw new BusinessError('対象の申請が見つかりません。', 404);
  res.json(r);
}));

generalRouter.post('/validate', handler(async (req, res) => {
  const draft = normalize(req.body, req.ctx.user);
  const type = await req.ctx.master.getRequestType(draft.requestTypeCode);
  if (!type) throw new BusinessError('申請種別を選んでください。');
  res.json({ issues: await req.ctx.general.validate(draft, type) });
}));

generalRouter.post('/', handler(async (req, res) => {
  const id = await req.ctx.general.save(req.ctx.user, normalize(req.body, req.ctx.user));
  res.json(await req.ctx.general.get(id));
}));

generalRouter.put('/:id', handler(async (req, res) => {
  const id = await req.ctx.general.save(req.ctx.user, {
    ...normalize(req.body, req.ctx.user), requestId: Number(req.params.id),
  });
  res.json(await req.ctx.general.get(id));
}));

generalRouter.delete('/:id', handler(async (req, res) => {
  await req.ctx.general.delete(req.ctx.user, Number(req.params.id));
  res.json({ ok: true });
}));

for (const [path, method] of [
  ['submit', 'submit'], ['approve', 'approve'], ['reject', 'reject'],
  ['return', 'return_'], ['cancel', 'cancel'],
]) {
  generalRouter.post(`/:id/${path}`, handler(async (req, res) => {
    await req.ctx.general[method](req.ctx.user, Number(req.params.id), req.body?.comment ?? null);
    res.json(await req.ctx.general.get(Number(req.params.id)));
  }));
}

function normalize(body, user) {
  const b = body ?? {};
  return {
    requestId: Number(b.requestId ?? 0),
    requestNo: b.requestNo ?? '',
    requestTypeCode: b.requestTypeCode ?? '',
    applicantUserId: Number(b.applicantUserId ?? user.userId),
    deptCode: b.deptCode ?? user.deptCode,
    requestDate: b.requestDate,
    title: b.title ?? '',
    amount: Number(b.amount ?? 0),
    body: b.body ?? null,
    remarks: b.remarks ?? null,
    status: b.status ?? 'DRAFT',
    statusName: b.statusName ?? '',
    isEditable: b.isEditable !== false,
    rowVer: b.rowVer ?? null,
    values: b.values ?? {},
  };
}
