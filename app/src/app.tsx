import { PropsWithChildren, useState } from 'react';
import Taro, { useLaunch, useDidShow, useDidHide } from '@tarojs/taro';
import { View, Text } from '@tarojs/components';
import { userApi } from '@/services';
import { ensureLogin } from '@/services/login';
import { track, trackNow, flush } from '@/services/analytics';
import { installErrorReport } from '@/services/errorReport';
// taroify 图标样式:本地化副本(字体 base64 内联),不再依赖远程 CDN 字体
import '@/styles/taroify-icons.scss';
import './app.scss';

/**
 * 启动遮罩只盖冷启动的「静默登录 + 新用户判断」窗口期,
 * 避免先闪一版空数据首页、新用户再闪一次 reLaunch 到引导页。
 * 模块级标记:App 组件按页面树实例化时,后挂载的树直接跳过遮罩。
 */
let bootHidden = false;

/**
 * 微信启动场景码 → 短名。分析增长来源用:分享卡带来的量(share_chat/share_group)
 * 和自然量(main)要能分开看;没映射到的场景记原始码,不猜。
 */
const SCENE_NAME: Record<number, string> = {
  1001: 'main',
  1007: 'share_chat',
  1008: 'share_group',
  1011: 'qr',
  1014: 'share_card',
  1023: 'appshare',
  1037: 'app_open',
  1089: 'chat_history'
};

/** 本会话开始的时刻(session_end 计算停留时长用) */
let sessionStart = 0;

const FIRST_REF_KEY = 'bodyos.first_ref';

interface LaunchOptions {
  scene?: number;
  path?: string;
  query?: Record<string, string | undefined>;
}

function extractRef(opts?: LaunchOptions): { ref: string; qrScene: string } {
  const q = opts?.query || {};
  const rawScene = typeof q.scene === 'string' ? q.scene : '';
  let qrScene = '';
  if (rawScene) {
    try { qrScene = decodeURIComponent(rawScene).slice(0, 32); } catch { qrScene = rawScene.slice(0, 32); }
  }
  const ref = (typeof q.ref === 'string' && q.ref.trim())
    ? q.ref.trim().slice(0, 32)
    : (qrScene || '');
  return { ref, qrScene };
}

function saveFirstRef(ref: string): void {
  if (!ref) return;
  try {
    if (!Taro.getStorageSync(FIRST_REF_KEY)) {
      Taro.setStorageSync(FIRST_REF_KEY, ref);
    }
  } catch { /* ignore */ }
}

function App({ children }: PropsWithChildren<unknown>) {
  const [booted, setBooted] = useState(bootHidden);

  useLaunch((options) => {
    if (bootHidden) return;
    const opts = options as LaunchOptions | undefined;
    const scene = Number(opts?.scene) || 0;
    const { ref, qrScene } = extractRef(opts);
    saveFirstRef(ref);
    const landingPath = opts?.path || '';
    const isPlanShareEntry = landingPath.includes('plan-share') && Boolean(opts?.query?.code);

    // 全局报错钩子要抢在一切业务之前挂上 —— 启动阶段的异常也是异常
    installErrorReport();
    const boot = async () => {
      // 静默登录(weapp):拿 token,失败不阻塞,后续请求走无 token 回落。
      await ensureLogin();
      // 新用户检测:无激活目标时进入引导页设置目标。
      // 若好友点开的是「训练计划分享卡片」落地页,或用户主动点过「先逛逛，跳过」，不强行打断进首页。
      let skippedOnboarding = false;
      try { skippedOnboarding = Boolean(Taro.getStorageSync('bodyos.onboarding.skipped')); } catch { /* ignore */ }
      const goals = await userApi.listGoals().catch(() => null);
      if (goals && goals.length === 0 && !isPlanShareEntry && !skippedOnboarding) {
        await Taro.reLaunch({ url: '/pages/onboarding/index' }).catch(() => undefined);
      }
      // 启动归因:这条走 trackNow(不进队列),冷启动必达
      trackNow('app_launch', 'activation', {
        scene,
        ch: SCENE_NAME[scene] || 'other',
        path: landingPath,
        ref: ref || undefined,
        qrScene: qrScene || undefined,
        newUser: goals ? goals.length === 0 : null
      });
    };
    // 与 6s 兜底竞速:慢网时不再让用户停在遮罩上,交给页面自身加载态
    void Promise.race([boot(), new Promise((resolve) => setTimeout(resolve, 6000))])
      .finally(() => {
        bootHidden = true;
        setBooted(true);
      });
  });

  useDidShow((options) => {
    // 冷启动/从后台回前台都算一次会话的开始
    sessionStart = Date.now();
    // 热启带分享来源参数时补记一次归因(冷启动已由 useLaunch 记录,通过 bootHidden 区分)
    if (bootHidden && options) {
      const opts = options as LaunchOptions;
      const { ref, qrScene } = extractRef(opts);
      if (ref) {
        saveFirstRef(ref);
        const scene = Number(opts.scene) || 0;
        track('app_launch', 'activation', {
          scene,
          ch: SCENE_NAME[scene] || 'other',
          path: opts.path || '',
          ref,
          qrScene: qrScene || undefined,
          warm: true
        });
      }
    }
  });

  // 应用切后台:先记停留时长,再把剩余事件(含这条)整批上报出去
  useDidHide(() => {
    if (sessionStart) {
      track('session_end', 'activation', { sec: Math.round((Date.now() - sessionStart) / 1000) });
      sessionStart = 0;
    }
    flush().catch(() => undefined);
  });

  return (
    <>
      {children}
      {!booted && (
        <View className="boot-splash">
          <View className="boot-logo">
            <Text className="boot-logo-text">轻</Text>
          </View>
          <Text className="boot-name">轻身记</Text>
          <Text className="boot-slogan">记录饮食、运动与身体数据，看清每一天的变化</Text>
          <View className="boot-spinner" />
          <Text className="boot-tip">正在进入…</Text>
        </View>
      )}
    </>
  );
}

export default App;
