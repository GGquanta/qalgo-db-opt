/** 容器内构建为 docker 模式。落地页的 production / development 构建不含管理页。 */
export const dockerSurface = import.meta.env.MODE === "docker";
