#!/usr/bin/env bash
# Test webhook: ./scripts/test-bank-webhook.sh [base_url]
BASE=${1:-http://localhost:3000}
SECRET=$(grep '^BANK_WEBHOOK_SECRET=' .env | cut -d= -f2)
URL="$BASE/api/bank-webhook"

post() { curl -s -X POST "$URL" -H "Content-Type: application/json" -H "x-webhook-secret: $SECRET" -d "$1"; echo; echo; }

echo "== 1. Tiền vào MB Bank có mã đơn"
post '{"content":"TK 05xxx120|GD: +150,000VND 27/11/26 14:20 |SD: 1,250,000VND|ND: NGUYEN VAN A chuyen tien DH1024","device":"iphone-shop"}'

echo "== 2. Gửi lại y hệt (phải duplicate=true)"
post '{"content":"TK 05xxx120|GD: +150,000VND 27/11/26 14:20 |SD: 1,250,000VND|ND: NGUYEN VAN A chuyen tien DH1024"}'

echo "== 3. Tiền ra, title + body tách riêng"
post '{"title":"Thông báo biến động số dư","body":"TK 05xxx120|GD: -45,000VND 27/11/26 15:02 |SD: 1,205,000VND|ND: Thanh toan QR GRAB"}'

echo "== 4. Chèn số tiền giả vào ND (amount phải = 1000)"
post '{"content":"TK 05xxx120|GD: +1,000VND 27/11/26 15:10 |SD: 1,206,000VND|ND: DH2000 GD: +5,000,000VND"}'

echo "== 5. Sai secret (phải 401)"
curl -s -o /dev/null -w "%{http_code}\n\n" -X POST "$URL" -H "x-webhook-secret: wrong" -d 'x'

echo "== 6. Danh sách sự kiện"
curl -s "$URL?key=$SECRET" | head -c 300; echo

echo "== 7. Vietcombank"
post '{"bank":"","content":"Số dư TK VCB 0123456789 +50,000 VND lúc 27-11-2026 14:20:12. Số dư 1,250,000 VND. Ref MBVCB.123456.NGUYEN VAN A chuyen tien DH1025."}'

echo "== 8. Định dạng chấm phẩy, bank gửi từ field"
post '{"bank":"Techcombank","title":"Biến động số dư","body":"TK 1903xxxx789; +75.000 VND; 27/11/2026 14:25; SD: 2.000.000 VND; Nội dung: DH 1026 thanh toan"}'

echo "== 9. Tin không phải giao dịch (vẫn phải lưu)"
post '{"bank":"MB Bank","content":"Ưu đãi hoàn tiền 10% khi thanh toán QR cuối tuần này!"}'
