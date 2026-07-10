import openpyxl
import re

def process_excel_dates(input_path, output_path):
    # 加载 Excel 工作簿
    wb = openpyxl.load_workbook(input_path)
    sheet = wb.active

    # 用于缓存上一个有效的日期
    last_valid_date = None

    # 遍历 A 列的所有行（假设数据从第 1 行开始）
    for row in range(1, sheet.max_row + 1):
        cell = sheet[f'A{row}']
        val = cell.value

        # 将单元格内容安全地转换为字符串，并去除前后空格
        val_str = "" if val is None else str(val).strip()

        # 规则 1：如果是 "YYYY.M.D" 完整格式（如 2026.1.1, 2026.12.31）
        if re.match(r'^\d{4}\.\d{1,2}\.\d{1,2}$', val_str):
            last_valid_date = val_str
            cell.value = val_str  # 保持原样

        # 规则 2：如果是 "M.D" 格式（例如 2.2, 12.31），默认补全 2026 年份
        elif re.match(r'^\d{1,2}\.\d{1,2}$', val_str):
            new_date = f"2026.{val_str}"
            last_valid_date = new_date
            cell.value = new_date

        # 规则 3 和 新规则 4：如果是空白，或者任何其他不符合上述两种情况的乱码/文本
        else:
            # 按照空白处理，继承上一个有效单元格的日期
            if last_valid_date is not None:
                cell.value = last_valid_date
            else:
                # 如果这是第一行且不符合规则，可以将其清空或保持原样
                # 这里将其清空，严格贯彻“按空白处理”的逻辑
                cell.value = ""

    # 保存处理后的结果
    wb.save(output_path)
    print(f"数据处理完毕！已保存至: {output_path}")

if __name__ == "__main__":
    # 请在这里修改为你的实际文件路径
    INPUT_FILE = '进货记录.xlsx'
    OUTPUT_FILE = '进货记录_处理后.xlsx'
    
    process_excel_dates(INPUT_FILE, OUTPUT_FILE)