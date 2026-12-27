import type { ComponentType } from "react"
import { Navigate, type RouteObject } from "react-router-dom"

function page(load: () => Promise<{ default: ComponentType }>) {
  return async () => ({ Component: (await load()).default })
}

export const routes: RouteObject[] = [
  { path: "/", element: <Navigate to="/home" replace /> },
  { path: "/home", lazy: page(() => import("@/app/home-1/page")) },
  { path: "/home-1", element: <Navigate to="/home" replace /> },
  { path: "/home-2", element: <Navigate to="/home" replace /> },
  { path: "/home-3", element: <Navigate to="/home" replace /> },
  { path: "/home-4", element: <Navigate to="/home" replace /> },
  { path: "/queue", lazy: page(() => import("@/app/queue/page")) },
  { path: "/chat", lazy: page(() => import("@/app/chat/page")) },
  { path: "/overview", lazy: page(() => import("@/app/overview/page")) },
  { path: "/radar", lazy: page(() => import("@/app/radar/page")) },
  { path: "/evals", lazy: page(() => import("@/app/evals/page")) },
  { path: "/brands", lazy: page(() => import("@/app/brands/page")) },
  {
    path: "/errors/not-found",
    lazy: page(() => import("@/app/errors/not-found/page")),
  },
  { path: "*", element: <Navigate to="/home" replace /> },
]
