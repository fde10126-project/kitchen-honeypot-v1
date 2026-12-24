"""預算超支自動停用計費（Cloud Run functions，由預算的 Pub/Sub 通知觸發）。

流程：預算每天會發好幾次通知（目前花費 costAmount、預算 budgetAmount）到 Pub/Sub 主題
→ 這支函式收到後，花費超過預算就把專案的計費帳戶解除連結 → 所有付費資源停止（主機會被關掉）。
恢復：主控台 → 帳單 → 帳戶管理 → 把專案重新連結到帳單帳戶，再啟動主機。

環境變數：
  TARGET_PROJECT_ID  要停用計費的專案
  DRY_RUN=1          只記錄、不真的停用（測試用）
"""
import base64
import json
import os


def should_stop(payload):
    """花費超過預算才停用。回傳 (要不要停, 說明)。"""
    cost, budget = payload.get("costAmount"), payload.get("budgetAmount")
    if not isinstance(cost, (int, float)) or not isinstance(budget, (int, float)):
        return False, f"通知格式不對，不處理：{payload}"
    if cost <= budget:
        return False, f"花費 {cost} 未超過預算 {budget}，不處理"
    return True, f"花費 {cost} 超過預算 {budget}"


def disable_billing(project_id):
    from google.cloud import billing_v1   # 只在雲端執行時載入

    client = billing_v1.CloudBillingClient()
    name = f"projects/{project_id}"
    if not client.get_project_billing_info(name=name).billing_enabled:
        return "計費已經是停用狀態"
    client.update_project_billing_info(
        name=name, project_billing_info=billing_v1.ProjectBillingInfo(billing_account_name=""))
    return f"已停用專案 {project_id} 的計費"


def handle(message_data_b64):
    payload = json.loads(base64.b64decode(message_data_b64).decode("utf-8"))
    stop, reason = should_stop(payload)
    if not stop:
        return reason
    if os.environ.get("DRY_RUN") == "1":
        return f"（模擬）{reason}，正式模式會停用計費"
    return f"{reason}，{disable_billing(os.environ['TARGET_PROJECT_ID'])}"


try:
    import functions_framework

    @functions_framework.cloud_event
    def stop_billing(cloud_event):
        print(handle(cloud_event.data["message"]["data"]))
except ImportError:   # 本機跑測試時沒有 functions_framework
    pass
