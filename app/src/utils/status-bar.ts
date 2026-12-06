import Taro from '@tarojs/taro';

export interface NavMetrics {
  /** 系统状态栏高度 (px) */
  statusBarHeight: number;
  /** 微信右上角原生胶囊顶部坐标 (px) */
  menuTop: number;
  /** 微信原生胶囊高度 (px) */
  menuHeight: number;
  /** 微信原生胶囊下沿坐标 (px)，全屏/高屏弹层顶部不得越过此线 */
  menuBottom: number;
  /** 右侧需为微信胶囊预留的安全内边距 (px) */
  rightInset: number;
  /** 自定义顶栏总高度 (px) */
  navBarHeight: number;
}

/**
 * 状态栏高度(px)。
 *
 * 只有 `navigationStyle: 'custom'` 的页面需要它:原生导航栏会自己让出状态栏,
 * 自定义头得自己补 —— 少补这一块,标题就压在时间/信号下面。
 */
export function statusBarHeight(): number {
  try {
    const h = Taro.getSystemInfoSync().statusBarHeight;
    return typeof h === 'number' && h > 0 ? h : 20;
  } catch {
    return 20;
  }
}

/**
 * 动态读取微信右上角原生胶囊几何尺寸（兼容灵动岛、刘海屏与安卓异形屏）。
 *
 * 严禁在自定义导航页写死固定像素：
 * - 顶栏内容行 `paddingTop` 对齐 `menuTop`、`height` 对齐 `menuHeight`
 * - 顶栏行右侧留白 `paddingRight: rightInset`，确保绝不与系统胶囊重叠
 */
export function getNavMetrics(): NavMetrics {
  const sbh = statusBarHeight();
  try {
    const sys = Taro.getSystemInfoSync();
    const winW = typeof sys.windowWidth === 'number' && sys.windowWidth > 0 ? sys.windowWidth : 375;
    const fn = (Taro as unknown as {
      getMenuButtonBoundingClientRect?: () => { top: number; height: number; bottom: number; left: number; width: number };
    }).getMenuButtonBoundingClientRect;
    const rect = fn ? fn.call(Taro) : null;
    if (rect && rect.height > 0 && rect.left > 0) {
      const gap = Math.max(4, rect.top - sbh);
      const rightInset = Math.max(96, Math.ceil(winW - rect.left + 12));
      return {
        statusBarHeight: sbh,
        menuTop: rect.top,
        menuHeight: rect.height,
        menuBottom: rect.bottom,
        rightInset,
        navBarHeight: rect.bottom + gap
      };
    }
  } catch {
    /* H5 或极早期基础库走下方兜底 */
  }
  const menuTop = sbh + 6;
  const menuHeight = 32;
  return {
    statusBarHeight: sbh,
    menuTop,
    menuHeight,
    menuBottom: menuTop + menuHeight,
    rightInset: 104,
    navBarHeight: menuTop + menuHeight + 6
  };
}
