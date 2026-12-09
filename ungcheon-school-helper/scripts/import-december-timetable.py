"""Convert the December plan to a private JSON attachment. Never write it into the app tree."""
import argparse
import datetime
import json
from pathlib import Path
import re
import openpyxl


def convert(book):
    sheet = book['교사별 시간표(보강입력)']
    classes = book['전체시간표']
    original = book['교사별 시간표']
    year = int(re.search(r'(20\d\d)년', sheet['B2'].value)[1])
    legend = {sheet.cell(2, col)._style.fillId: sheet.cell(2, col).value for col in (14, 15, 16)}
    rows = [r for r in range(7, sheet.max_row + 1) if sheet.cell(r, 2).value]
    teachers = {sheet.cell(r, 2).value.strip(): {} for r in rows}
    assert len(teachers) == len(rows) and set(legend.values()) == {'교환', '출장', '보강'}
    days = {}
    for col in range(3, sheet.max_column + 1):
        header = sheet.cell(3, col).value
        if header:
            month, day = map(int, re.match(r'(\d+)/(\d+)', header).groups())
            date = datetime.date(year, month, day).isoformat()
            days[date] = [[], []]
            for table in teachers.values():
                table[date] = []
        period = int(re.match(r'(\d+)교시', sheet.cell(4, col).value)[1])
        assert classes.cell(3, col).value == header and classes.cell(4, col).value == period
        for index in range(2):
            rule = sheet.cell(5 + index, col).value
            assert rule == classes.cell(5 + index, col).value and len(days[date][index]) + 1 == period
            days[date][index].append(rule)
        covered = {}
        for r in rows:
            c = sheet.cell(r, col)
            if legend.get(c._style.fillId) == '보강':
                sources = [n for n in rows if n != r and sheet.cell(n,col).value == c.value and original.cell(n,col).value == c.value]
                assert len(sources) == 1 and sources[0] not in covered
                covered[sources[0]] = True
        for r in rows:
            name = sheet.cell(r, 2).value.strip()
            c = sheet.cell(r, col)
            badge = legend.get(c._style.fillId, '')
            value = str(c.value or '').strip()
            if r in covered:
                value, badge = '', '보강 배정 완료'
            if not value and all(rule[-1] == '창체' for rule in days[date]):
                value, badge = '창체', '공통 활동'
            teachers[name][date].append([value, badge] if badge else value)
    assert list(days) == [f'2026-12-{d}' for d in (21, 22, 23, 24, 28)]
    return {'days': days, 'teachers': teachers}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('workbook', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if Path(__file__).resolve().parents[2] in args.output.resolve().parents:
        parser.error('Save school data outside the public source checkout.')
    result = convert(openpyxl.load_workbook(args.workbook, data_only=True))
    args.output.write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f"{len(result['teachers'])} teachers, {len(result['days'])} dates")
