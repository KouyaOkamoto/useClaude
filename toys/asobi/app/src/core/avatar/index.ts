// アバター（パーツを選んで組み合わせる似顔絵）の入口
export { AVATAR_VERSION, AVATAR_FIELDS, DEFAULT_AVATAR, normalizeAvatar, randomAvatar, avatarEquals, avatarKey, selectableIds, optionCount, type AvatarData, type AvatarField } from "./schema";
export { EXPRESSIONS, EXPRESSION_LABELS, type Expression } from "./parts";
export { renderAvatar, avatarSvg, avatarDataUrl, avatarImage, type AvatarRenderOptions } from "./render";
