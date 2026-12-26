import { useEffect, useState } from 'react';
import { Button, Text, Textarea, View } from '@tarojs/components';
import Taro, { useDidShow, useShareAppMessage } from '@tarojs/taro';
import Screen from '@/components/Screen';
import { track } from '@/services/analytics';
import {
  createSharedPlan,
  getSharedPlan,
  markSharedPlanImported,
  type SharedPlanDto
} from '@/services/training';
import { copyText, toast } from '@/utils/ui';
import { navigate } from '@/utils/nav';
import { loadText } from '../engine/load';
import { addImportedDays, planToText, parsePlanText, type PlanTextParse } from '../engine/plan-text';
import { schemeText } from '../engine/timed';
import { loadPlan, savePlan } from '../engine/store';
import { autoSync } from '../engine/sync';
import type { PlanDay, TrainingPlan } from '../engine/types';
import './index.scss';

const GOAL_LABEL: Record<string, string> = {
  muscle: '增肌',
  fatloss: '减脂',
  endurance: '耐力'
};

function buildShareMeta(p: TrainingPlan): { title: string; summary: string } {
  const goal = GOAL_LABEL[p.goal] || '综合';
  const dayNames = p.days.slice(0, 3).map((d) => d.title).join(' / ');
  const title = `${p.days.length} 天${goal}训练计划`;
  const summary = dayNames
    ? `${dayNames}${p.days.length > 3 ? ' 等' : ''} · 约 ${p.sessionMin || 40} 分钟/次`
    : `每周 ${p.days.length} 练 · 约 ${p.sessionMin || 40} 分钟/次`;
  return { title, summary };
}

function asTrainingPlan(payload: unknown): TrainingPlan | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const p = payload as Partial<TrainingPlan>;
  if (!Array.isArray(p.days) || p.days.length === 0) return null;
  return {
    id: `imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
    goal: p.goal || 'muscle',
    level: p.level || 'beginner',
    access: p.access || 'body',
    daysPerWeek: p.days.length,
    sessionMin: p.sessionMin || 40,
    days: p.days,
    doneCount: 0,
    lastNote: '导入自好友分享的训练计划',
    schedule: p.schedule
  };
}

/**
 * 计划分享 —— 双模式：
 * 1. 好友落地模式（URL 带 ?code=XXXXXXXX）：无需注册/登录即可直接预览整套周课表，
 *    并提供「存为我的计划」与「追加到当前计划」一键导入。
 * 2. 我的分享模式：预生成 8 位短码支持微信原生卡片直发给好友，同时保留文字复制与剪贴板导入。
 */
export default function PlanSharePage() {
  const routerParams = Taro.getCurrentInstance().router?.params || {};
  const incomingCode = String(routerParams.code || '').trim().toUpperCase();
  const refTag = String(routerParams.ref || '').trim();

  const [myPlan, setMyPlan] = useState<TrainingPlan | null>(() => loadPlan());
  const [text, setText] = useState('');
  const [paste, setPaste] = useState('');
  const [parsed, setParsed] = useState<PlanTextParse | null>(null);
  const [done, setDone] = useState('');

  // 自己的计划预生成短码（供微信原生转发按钮零延迟使用）
  const [myShare, setMyShare] = useState<SharedPlanDto | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [mode, setMode] = useState<'share' | 'import'>('share');

  // 好友点开卡片看到的分享计划
  const [remote, setRemote] = useState<SharedPlanDto | null>(null);
  const [remotePlan, setRemotePlan] = useState<TrainingPlan | null>(null);
  const [remoteLoading, setRemoteLoading] = useState(Boolean(incomingCode));
  const [remoteErr, setRemoteErr] = useState('');
  const [importing, setImporting] = useState(false);

  useDidShow(() => {
    const p = loadPlan();
    setMyPlan(p);
    setText(p ? planToText(p) : '');
    if (!incomingCode) {
      track('training_plan_share_view', 'other');
    }
  });

  // 好友落地模式：拉取公开计划快照
  useEffect(() => {
    if (!incomingCode) return;
    let alive = true;
    setRemoteLoading(true);
    setRemoteErr('');
    track('plan_card_open', 'activation', { code: incomingCode, ref: refTag || 'plan_share' });
    getSharedPlan(incomingCode)
      .then((dto) => {
        if (!alive) return;
        const parsedPlan = asTrainingPlan(dto.payload);
        if (!parsedPlan) {
          setRemoteErr('这份计划的内容格式不完整，暂时无法导入。');
          return;
        }
        setRemote(dto);
        setRemotePlan(parsedPlan);
      })
      .catch((e) => {
        if (!alive) return;
        setRemoteErr(e instanceof Error ? e.message : '加载失败，请稍后重试');
      })
      .finally(() => {
        if (alive) setRemoteLoading(false);
      });
    return () => { alive = false; };
  }, [incomingCode, refTag]);

  // 自己分享模式：预生成短码
  useEffect(() => {
    if (incomingCode || !myPlan) return;
    let alive = true;
    const meta = buildShareMeta(myPlan);
    setShareBusy(true);
    createSharedPlan({
      title: meta.title,
      summary: meta.summary,
      payload: {
        goal: myPlan.goal,
        level: myPlan.level,
        access: myPlan.access,
        sessionMin: myPlan.sessionMin,
        days: myPlan.days,
        schedule: myPlan.schedule
      }
    })
      .then((dto) => { if (alive) setMyShare(dto); })
      .catch(() => undefined)
      .finally(() => { if (alive) setShareBusy(false); });
    return () => { alive = false; };
  }, [incomingCode, myPlan]);

  useShareAppMessage(() => {
    const code = incomingCode || myShare?.code || '';
    const title = incomingCode && remote
      ? `推荐这套「${remote.title}」，点开直接照练`
      : myPlan
        ? `我的「${buildShareMeta(myPlan).title}」，点开直接照练`
        : '轻身记 · 饮食、运动与身体记录';
    track('plan_card_share', 'activation', { code, from: incomingCode ? 'incoming' : 'mine' });
    if (code) {
      return {
        title,
        path: `/pkg-exercise/plan-share/index?code=${encodeURIComponent(code)}&ref=plan_share`
      };
    }
    return {
      title,
      path: '/pages/home/index?ref=plan_share'
    };
  });

  const dayCount = myPlan?.days.length ?? 0;

  const importRemoteAsMine = async () => {
    if (!remotePlan || importing) return;
    if (myPlan) {
      const { confirm } = await Taro.showModal({
        title: '存为我的训练计划',
        content: `将替换你当前的 ${myPlan.days.length} 天计划（过往训练记录会完整保留）。`,
        confirmText: '存为我的计划',
        cancelText: '再想想'
      });
      if (!confirm) return;
    }
    setImporting(true);
    try {
      savePlan(remotePlan);
      void autoSync().catch(() => undefined);
      if (incomingCode) {
        await markSharedPlanImported(incomingCode).catch(() => undefined);
      }
      track('plan_card_import', 'activation', { code: incomingCode, mode: 'replace', hadPlan: Boolean(myPlan) });
      toast('已存入你的训练计划', 'success');
      setTimeout(() => navigate('/pkg-exercise/plan-view/index', { replace: true }), 450);
    } finally {
      setImporting(false);
    }
  };

  const importRemoteAppend = async () => {
    if (!remotePlan || !myPlan || importing) return;
    setImporting(true);
    try {
      const next = addImportedDays(myPlan, remotePlan.days);
      savePlan(next);
      void autoSync().catch(() => undefined);
      if (incomingCode) {
        await markSharedPlanImported(incomingCode).catch(() => undefined);
      }
      track('plan_card_import', 'activation', { code: incomingCode, mode: 'append', hadPlan: true });
      toast('已追加到你的计划', 'success');
      setTimeout(() => navigate('/pkg-exercise/plan-view/index', { replace: true }), 450);
    } finally {
      setImporting(false);
    }
  };

  // ---- 好友点开卡片的专属落地视图 ----
  if (incomingCode) {
    return (
      <Screen className="ps-page">
        {remoteLoading ? (
          <View className="card ps-remote-state">
            <Text className="fs-h1">正在打开训练计划…</Text>
            <Text className="fs-mini text-secondary">好友分享的周课表马上就绪</Text>
          </View>
        ) : remoteErr || !remote || !remotePlan ? (
          <View className="card ps-remote-state">
            <Text className="fs-h1">暂时打不开这份计划</Text>
            <Text className="fs-mini text-secondary">{remoteErr || '链接可能已过期'}</Text>
            <Button
              className="btn btn--primary btn--block ps-empty-cta"
              onClick={() => navigate('/pkg-exercise/plan-build/index', { replace: true })}
            >
              自己去挑一套计划
            </Button>
          </View>
        ) : (
          <>
            <View className="ps-remote-hero">
              <Text className="ps-rh-kicker">
                好友分享的训练计划{remote.importCount > 0 ? ` · 已有 ${remote.importCount} 人导入` : ''}
              </Text>
              <Text className="ps-rh-title">{remote.title}</Text>
              <Text className="ps-rh-sub">{remote.summary || `每周 ${remotePlan.days.length} 练`}</Text>
            </View>

            <View className="card ps-block">
              <Text className="ps-title">整套课表预览（{remotePlan.days.length} 天）</Text>
              {remotePlan.days.map((d) => (
                <View className="ps-preview" key={d.key}>
                  <View className="ps-preview-head">
                    <Text className="ps-preview-day">{d.title}</Text>
                    <Text className={`ps-preview-tag${d.kind === 'cardio' ? ' is-cardio' : ''}`}>
                      {d.kind === 'cardio'
                        ? `有氧 · ${d.cardio?.targetMin ?? d.estMin} 分钟`
                        : `${d.items.length} 个动作 · 约 ${d.estMin} 分钟`}
                    </Text>
                  </View>
                  {d.kind === 'cardio' ? (
                    <Text className="fs-mini ps-preview-item">
                      {d.cardio?.type || d.title} · 目标 {d.cardio?.targetMin ?? d.estMin} 分钟
                    </Text>
                  ) : (
                    d.items.map((it, i) => (
                      <Text className="fs-mini ps-preview-item" key={`${it.exerciseId}-${i}`}>
                        {[
                          it.nameZh,
                          schemeText(it),
                          loadText(it.exerciseId, it.weightKg),
                          it.superset ? '超级组' : null
                        ].filter(Boolean).join(' · ')}
                      </Text>
                    ))
                  )}
                </View>
              ))}
            </View>

            <View className="card ps-remote-cta">
              <Button
                className="btn btn--primary btn--block"
                loading={importing}
                onClick={importRemoteAsMine}
              >
                {myPlan ? '存为我的计划（替换当前）' : '存为我的计划 · 立即开练'}
              </Button>
              {myPlan && (
                <Button
                  className="btn btn--secondary btn--block"
                  disabled={importing}
                  onClick={importRemoteAppend}
                >
                  追加到当前计划（不动原有 {myPlan.days.length} 天）
                </Button>
              )}
              <Button className="ps-share-link-btn" openType="share">
                转发给其他微信好友 ›
              </Button>
            </View>
          </>
        )}
      </Screen>
    );
  }

  // ---- 自己的计划分享 & 文字导入模式 ----
  const doCopy = async () => {
    if (!text) { toast('还没有计划可以分享', 'none'); return; }
    setDone('');
    const ok = await copyText(text);
    toast(ok ? '已复制,可以粘到微信里' : '复制没成功,请在下面长按全选复制', ok ? 'success' : 'none');
    track('training_plan_share_copy', 'other');
  };

  const readClipboard = async () => {
    try {
      const r = await Taro.getClipboardData({});
      const v = (r as { data?: string }).data ?? '';
      if (!v.trim()) { toast('剪贴板里没有文字', 'none'); return; }
      doParse(v);
    } catch {
      toast('读不到剪贴板,手动粘一下', 'none');
    }
  };

  const doParse = (v: string) => {
    setPaste(v);
    setDone('');
    if (!v.trim()) { setParsed(null); return; }
    setParsed(parsePlanText(v, {
      fallback: myPlan ? { goal: myPlan.goal, level: myPlan.level, access: myPlan.access } : undefined
    }));
  };

  const applyAddDay = (days: PlanDay[]) => {
    if (!myPlan) return;
    const next = addImportedDays(myPlan, days);
    savePlan(next);
    setMyPlan(next);
    track('training_plan_import_add', 'other');
    setDone(`已加进你的计划:${days.map((d) => d.title).join(' / ')}`);
    setParsed(null);
    setPaste('');
    setText(planToText(next));
    toast('已加进计划');
  };

  const applyReplace = async (next: NonNullable<PlanTextParse['plan']>) => {
    const cur = myPlan;
    const { confirm } = await Taro.showModal({
      title: '替换当前计划',
      content: cur
        ? `现在的 ${cur.days.length} 天计划会被这份顶掉(练过的记录不受影响)。替换前先用「复制」把当前这份存下来,就能随时粘回来。`
        : '会写入这份计划。',
      confirmText: '替换',
      cancelText: '再想想'
    });
    if (!confirm) return;
    savePlan(next);
    setMyPlan(next);
    track('training_plan_import_replace', 'other');
    setDone(`已替换:${next.days.map((d) => d.title).join(' / ')}`);
    setParsed(null);
    setPaste('');
    setText(planToText(next));
    toast('计划已替换');
  };

  return (
    <Screen className="ps-page">
      <View className="ps-seg">
        <Text
          className={`ps-seg-item${mode === 'share' ? ' is-on' : ''}`}
          onClick={() => setMode('share')}
        >
          分享我的计划
        </Text>
        <Text
          className={`ps-seg-item${mode === 'import' ? ' is-on' : ''}`}
          onClick={() => setMode('import')}
        >
          导入好友计划
        </Text>
      </View>

      {mode === 'share' ? (
        myPlan ? (
          <>
            <View className="ps-remote-hero">
              <Text className="ps-rh-kicker">
                {myShare?.importCount ? `已有 ${myShare.importCount} 位朋友导入` : `每周 ${dayCount} 练`}
              </Text>
              <Text className="ps-rh-title">{buildShareMeta(myPlan).title}</Text>
              <Text className="ps-rh-sub">{buildShareMeta(myPlan).summary}</Text>
              <View className="ps-day-chips">
                {myPlan.days.map((d) => (
                  <Text key={d.key} className="ps-day-chip">
                    {d.title} · {d.kind === 'cardio' ? `${d.cardio?.targetMin ?? d.estMin}分` : `${d.items.length}动作`}
                  </Text>
                ))}
              </View>
            </View>

            <View className="card ps-block">
              <Button
                className="btn btn--primary btn--block"
                openType="share"
                disabled={shareBusy && !myShare}
              >
                {shareBusy && !myShare ? '正在生成分享卡片…' : '发给微信好友 ›'}
              </Button>
              <Button className="btn btn--secondary btn--block ps-empty-cta" onClick={doCopy}>
                复制计划文字
              </Button>
              {myShare && (
                <Text className="fs-mini text-secondary ps-code-hint">
                  分享码 {myShare.code}
                </Text>
              )}
              <Text className="fs-mini text-secondary ps-privacy">
                仅含动作与组次，不含体重和历史记录
              </Text>
            </View>
          </>
        ) : (
          <View className="card ps-block">
            <Text className="ps-title">还没有训练计划</Text>
            <Text className="fs-mini text-secondary ps-note">先挑一套模板或排一份自己的课表</Text>
            <Button
              className="btn btn--primary btn--block ps-empty-cta"
              onClick={() => navigate('/pkg-exercise/plan-build/index')}
            >
              去建一份计划
            </Button>
          </View>
        )
      ) : (
        <View className="card ps-block">
          <View className="ps-import-head">
            <Text className="ps-title">粘贴计划文字</Text>
            <View className="ps-import-ops">
              <Text className="ps-mini-act" onClick={readClipboard}>读剪贴板</Text>
              {!!paste && <Text className="ps-mini-act" onClick={() => doParse('')}>清空</Text>}
            </View>
          </View>
          <Textarea
            className="ps-area ps-area--in"
            value={paste}
            placeholder={'粘贴好友发来的计划文字，自动识别动作与组次'}
            maxlength={-1}
            onInput={(e) => doParse(e.detail.value)}
          />

          {parsed && !parsed.plan && (
            <Text className="fs-mini ps-warn">{parsed.reason}</Text>
          )}

          {parsed?.plan && (
            <>
              <Text className="fs-mini ps-ok">
                已识别 {parsed.days} 天 · {parsed.items} 个动作
              </Text>
              {parsed.plan.days.map((d) => (
                <View className="ps-preview" key={d.key}>
                  <Text className="ps-preview-day">{d.title}</Text>
                  {d.items.map((it, i) => (
                    <Text className="fs-mini ps-preview-item" key={`${it.exerciseId}-${i}`}>
                      {[
                        it.nameZh,
                        schemeText(it),
                        loadText(it.exerciseId, it.weightKg),
                        it.superset ? '超级组' : null
                      ].filter(Boolean).join(' · ')}
                    </Text>
                  ))}
                </View>
              ))}
              {!!parsed.dropped.length && (
                <View className="ps-issues">
                  <Text className="fs-mini ps-warn">
                    已跳过 {parsed.dropped.length} 行未识别内容
                  </Text>
                </View>
              )}
              <View className="ps-actions">
                <Button
                  className="btn btn--primary ps-act-btn"
                  disabled={!myPlan}
                  onClick={() => applyAddDay(parsed.plan!.days)}
                >
                  加进我的计划
                </Button>
                <Button
                  className="btn btn--secondary ps-act-btn"
                  onClick={() => applyReplace(parsed.plan!)}
                >
                  替换当前计划
                </Button>
              </View>
            </>
          )}
        </View>
      )}

      {done && (
        <View className="card ps-done">
          <Text className="ps-done-title">已导入</Text>
          <Text className="fs-mini ps-done-line">{done}</Text>
        </View>
      )}
    </Screen>
  );
}
