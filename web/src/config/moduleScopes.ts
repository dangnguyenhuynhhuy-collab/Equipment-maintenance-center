export type ScopeItem = { vi: string; zh: string }

export const MODULE_SCOPES: Record<string, ScopeItem[]> = {
  '/test-plan': [
    { vi: 'Lập kế hoạch lấy mẫu theo tuần, tháng, quý, năm', zh: '按周、月、季、年制定取样计划' },
    { vi: 'Theo dõi kế hoạch và thực tế lấy mẫu, cảnh báo quá hạn', zh: '跟踪计划与实际取样进度并预警超期' },
    { vi: 'Sao chép kế hoạch và xuất báo cáo kế hoạch', zh: '复制计划并导出计划报表' }
  ],
  '/samples': [
    { vi: 'Sinh mã mẫu tự động theo quy tắc có thể cấu hình', zh: '按可配置规则自动生成样品编号' },
    { vi: 'Theo dõi vòng đời mẫu từ lúc lấy mẫu đến khi nhận kết quả', zh: '跟踪样品从取样到出具结果的全流程' },
    { vi: 'Đính kèm ảnh mẫu, phiếu gửi mẫu và tài liệu liên quan', zh: '附样品照片、送样单与相关文件' }
  ],
  '/results': [
    { vi: 'Bộ chỉ tiêu tùy chỉnh theo từng loại dầu và phương pháp kiểm nghiệm', zh: '按油品种类与检测方法自定义检测指标' },
    { vi: 'Nhập kết quả thủ công hoặc import từ Excel', zh: '手工录入或从 Excel 导入检测结果' },
    { vi: 'Lưu lịch sử chỉnh sửa: giá trị cũ, mới, người thực hiện, thời gian', zh: '保存修改历史：原值、新值、操作人、时间' },
    { vi: 'So sánh kết quả giữa các lần kiểm nghiệm', zh: '对比不同检测批次的结果' }
  ],
  '/analysis': [
    { vi: 'Phân loại GREEN / YELLOW / ORANGE / RED theo tiêu chuẩn đã cấu hình', zh: '依据已配置标准判定 GREEN / YELLOW / ORANGE / RED' },
    { vi: 'Hỗ trợ giới hạn Min, Max, Range, Max/Min Allowable Value', zh: '支持最小值、最大值、区间、最大/最小允许值等限值方式' },
    { vi: 'Hiển thị "Chưa cấu hình tiêu chuẩn" khi thiếu tiêu chuẩn', zh: '缺少标准时显示“未配置标准”' }
  ],
  '/abnormality': [
    { vi: 'Ghi nhận nguyên nhân, biện pháp kiểm tra và giải pháp xử lý', zh: '记录原因、检查建议与纠正措施' },
    { vi: 'Theo dõi 5 trạng thái từ Open đến Closed', zh: '跟踪 Open 至 Closed 共 5 个处理状态' },
    { vi: 'Không cho đóng phiếu khi chưa có kết quả xác nhận', zh: '未填写验证结果时不允许关闭异常单' }
  ],
  '/trend': [
    { vi: 'Biểu đồ xu hướng độ nhớt, nước, NAS, TAN, hạt ISO 4406', zh: '粘度、水分、NAS、TAN、ISO 4406 颗粒趋势图' },
    { vi: 'So sánh kết quả hiện tại, lần trước, trung bình và giới hạn', zh: '对比当前值、上次值、平均值与限值' },
    { vi: 'Phát hiện xu hướng tăng hoặc giảm bất thường', zh: '识别异常上升或下降趋势' }
  ],
  '/vibration': [
    { vi: 'Vận tốc rung (mm/s) theo vị trí đo, 3 hướng H/V/A', zh: '按测点显示三向 (H/V/A) 振动速度 (mm/s)' },
    { vi: 'Xếp cấp A/B/C/D theo tiêu chuẩn 振动烈度', zh: '按振动烈度标准判定 A/B/C/D 等级' },
    { vi: 'Đối chiếu với kết quả dầu của cùng hộp số / trạm thủy lực', zh: '与同一减速机 / 液压站的油品结果对照' }
  ],
  '/thermal': [
    { vi: 'Nhiệt độ ảnh nhiệt tại điểm lấy mẫu dầu của hộp số và trạm thủy lực', zh: '减速机与液压站油品取样点的热成像温度' },
    { vi: 'Nhập nhiệt độ max, nhiệt độ môi trường và ảnh nhiệt', zh: '录入最高温度、环境温度及热成像图片' },
    { vi: 'Ngưỡng cảnh báo / nguy hiểm theo bộ phận, tạo phiếu bất thường', zh: '按部位设定警告 / 危险阈值，生成异常记录' }
  ],
  '/condition': [
    { vi: 'Tình trạng hộp số giảm tốc và trạm thủy lực theo rung động, ảnh nhiệt và dầu', zh: '按振动、热成像与油品评估减速机和液压站状态' },
    { vi: 'Nhập nhiệt độ ảnh nhiệt kèm ảnh tại điểm lấy mẫu dầu', zh: '在油品取样点录入热成像温度及图片' },
    { vi: 'Tạo phiếu bất thường từ rung động / nhiệt độ', zh: '由振动 / 温度生成异常记录' }
  ],
  '/reports': [
    { vi: 'Báo cáo tuần, tháng, quý, năm, bất thường, kế hoạch, so sánh phân xưởng', zh: '周报、月报、季报、年报、异常报表、计划报表、车间对比报表' },
    { vi: 'Xuất Excel (.xlsx), PDF, CSV và in trực tiếp', zh: '导出 Excel (.xlsx)、PDF、CSV 并支持直接打印' },
    { vi: 'Báo cáo song ngữ Việt – Trung', zh: '中越双语报表' }
  ]
}
