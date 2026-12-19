import { useLive } from "./live.tsx";
import { useCan } from "./session.tsx";

/** Why nothing can be sent to the greenhouse right now, or null when it can. */
export function useControlBlock(): string | null {
  const { state, link } = useLive();
  const canOperate = useCan("OPERATOR");
  if (!canOperate) return "Tài khoản của bạn chỉ được xem. Hãy nhờ Quản trị cấp quyền Người vận hành.";
  if (link === "DOWN") return "Không liên lạc được với máy chủ.";
  if (!state?.isBrokerConnected) return "Máy chủ chưa nối được MQTT nên không gửi lệnh được.";
  if (!state.node.isOnline) return "Nhà kính chưa kết nối nên không gửi lệnh được.";
  return null;
}
