import { useLayoutEffect, useRef } from "react";
import { Lock } from "lucide-react";
import { HomeRoutesProvider } from "@/hooks/useHomeRoutes";
import { NodeGrid } from "@/components/node/NodeGrid";
import { useAuth } from "@/hooks/useAuth";
import { usePublicConfig } from "@/hooks/usePublicConfig";

export default function Home({ search, alerts }: { search: string; alerts: HTMLElement | null }) {
  const { data: me, isPending: authPending } = useAuth();
  const { data: publicConfig } = usePublicConfig();
  // Activity disconnects layout effects while hidden. Restore after the grid
  // has its real height again, before the browser paints the returning page.
  const position = useRef(0);
  useLayoutEffect(() => {
    const remember = () => { position.current = window.scrollY; };
    window.scrollTo({ top: position.current, behavior: "instant" });
    window.addEventListener("scroll", remember, { passive: true });
    return () => window.removeEventListener("scroll", remember);
  }, []);

  // 私有站点拦截页。后端把 /api/public、/api/me 加进白名单（web/api/Auth.go
  // publicPaths），就是为了让前端能识别这个状态并提示登录,而不是让每个节点请求
  // 都 401 变成空白网格。
  //
  // 默认渲染网格,只有明确知道站点私有且访客确实未登录时才换成拦截页:这样常见的
  // 公开访问不会卡在 /api/public 的整页 spinner 上,而等待 authPending 也保证私有
  // 站点的已登录访客不会看到拦截页一闪。/api/public 偶发失败会落到网格(无法判定
  // 私有),这是可接受的取舍。
  if (publicConfig?.private_site === true && !authPending && me?.logged_in !== true) {
    return <PrivateSiteGate />;
  }

  return (
    <div className="py-2">
      <HomeRoutesProvider><NodeGrid search={search} alerts={alerts} /></HomeRoutesProvider>
    </div>
  );
}

// 私有站点对匿名访客显示。登录由 Komari 后端负责(密码 / OAuth / 2FA 都在
// /admin),所以这里新开标签页跳过去,而不是自己重写一套登录表单。访客回来时
// useAuth 的 refetchOnWindowFocus 会重新校验,登录后拦截页自动消失,无需手动刷新。
function PrivateSiteGate() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-center">
      <div className="grid h-12 w-12 place-items-center rounded-full bg-[var(--surface-elev)] text-[var(--text-tertiary)]">
        <Lock size={22} strokeWidth={2} />
      </div>
      <div className="space-y-2">
        <div className="text-[15px] font-semibold text-[var(--text-primary)]">
          站点已设为私有
        </div>
        <p className="max-w-[32rem] text-[13px] text-[var(--text-secondary)]">
          登录后即可查看节点数据。
        </p>
      </div>
      <a
        href="/admin"
        target="_blank"
        rel="noopener noreferrer"
        className="control-button px-4 py-2 text-[13px] font-medium"
      >
        前往登录
      </a>
    </div>
  );
}
