# 📒 TaskBook

เว็บแอปจด task ส่วนตัว/ทีม ธีมสมุดโน้ต ใช้ **โปรเจกต์เป็นชั้นบนสุด**
FastAPI + SQLite, หน้าเว็บเป็น vanilla JS (ไม่ต้อง build) รันด้วย Docker ได้ในคำสั่งเดียว

## ฟีเจอร์

- **Dashboard**: On me / Waiting on others / Due in 7 days / Overdue, ปฏิทินสัปดาห์นี้, การ์ดโปรเจกต์ (progress, ends, overdue, NEXT task)
- **Tasks**: Group by project / status / owner / tag / due, ค้นหา, กรอง (On me, Waiting, Due 7 วัน, Overdue, รายคน), ติ๊ก done
- **Quick add**: เพิ่มหลายงานพร้อมกัน บรรทัดละงาน (ดู syntax ด้านล่าง) · กด `n` หรือปุ่ม ＋
- **Calendar**: มุมมองเดือน เลือกแสดง/ซ่อนทีละโปรเจกต์
- **Show / hide**: ซ่อนโปรเจกต์หรือ task ได้ (เก็บใน DB จึง sync ทุกเครื่อง)
- **Team**: มอบหมาย `@ชื่อ` และติดตามงานที่รอคนอื่น `>ชื่อ`
- **Backup**: Export / Import JSON
- **Login ด้วยรหัสผ่าน** (ตั้งใน `.env`) · ใช้บนมือถือได้

### Quick add syntax

| Token | ความหมาย |
|---|---|
| `+PRJ-2026-044` / `+line3` | โปรเจกต์ (code หรือชื่อขึ้นต้น) · ถ้าบรรทัดมีแค่ `+code` จะสลับโปรเจกต์ให้บรรทัดถัดไป |
| `@Korn` | มอบหมายให้ (ไม่ใส่ = ตัวเอง) |
| `>Boss` | รอคนนี้อยู่ → สถานะ Waiting |
| `!today` `!tomorrow` `!+3` `!fri` `!20/12` `!20/12/2569` `!2026-12-20` | วันครบกำหนด (รองรับปี พ.ศ.) |
| `#pm` | แท็ก (ใส่ได้หลายอัน) |
| `*` | กำลังทำ (In progress) |

```
+PRJ-2026-044
Collect downtime data week 49 * !today #data
Calibrate pressure sensor M-07 @Tan !fri #pm
Vendor quote for servo >Boss !+3
```

---

## 0. ใช้บนเครื่อง Windows ของตัวเอง (ง่ายสุด)

1. ติดตั้ง **Python** จาก python.org (ตอนติดตั้งติ๊ก *Add python.exe to PATH*) และ **Git for Windows** จาก git-scm.com
2. เปิด Command Prompt แล้วสั่ง
   ```
   cd %USERPROFILE%\Documents
   git clone https://github.com/suwimonj0246-cmyk/Taskbook.git
   ```
   (ครั้งแรกจะเด้งหน้าล็อกอิน GitHub ให้กด *Sign in with your browser*)
3. เปิดโฟลเดอร์ `Documents\Taskbook` แล้ว **ดับเบิลคลิก `start-windows.bat`** → เบราว์เซอร์จะเปิด http://localhost:8000 ให้เอง
4. ปิดหน้าต่างดำเพื่อหยุดแอป · ข้อมูลเก็บใน `Taskbook\data\taskbook.db` (ไม่หายเมื่อปิด)
5. มีเวอร์ชันใหม่ → ดับเบิลคลิก `update-windows.bat` แล้วเปิด `start-windows.bat` ใหม่

> สำรองข้อมูล: คัดลอกไฟล์ `data\taskbook.db` เก็บไว้ หรือใช้ Settings → Export JSON

## 1. ทดลองบนเครื่องตัวเอง (ไม่ใช้ Docker)

```bash
pip install -r requirements-dev.txt
pytest -q                                 # ควรผ่านทั้ง 4 test
python3 -m uvicorn app.main:app --reload --port 8000
```
เปิด http://localhost:8000 (ถ้าไม่ตั้ง `APP_PASSWORD` จะไม่มีหน้า login)

## 2. รันด้วย Docker (เครื่องที่บ้าน / NAS / server)

```bash
cp .env.example .env        # แก้ APP_PASSWORD, APP_SECRET, TEAM
docker compose up -d --build
```
- เปิด `http://<ip-เครื่อง>:8000`
- ข้อมูลอยู่ใน volume `taskbook-data` (rebuild แล้วข้อมูลไม่หาย)

## 3. อัปเดตเวอร์ชันใหม่ (flow แบบในคลิป)

```bash
git pull
docker compose up -d --build
```
ถ้ามีผู้ช่วย AI ที่สั่ง shell บนเครื่องได้ ให้มันรัน 2 คำสั่งนี้ได้เลย

## 4. เข้าจากที่ไหนก็ได้ด้วย Cloudflare Tunnel

ต้องมีโดเมนที่อยู่บน Cloudflare (ฟรีก็ได้)

1. Cloudflare dashboard → **Zero Trust → Networks → Tunnels → Create a tunnel** → เลือก *Cloudflared*
2. คัดลอก **token** มาใส่ `TUNNEL_TOKEN=` ใน `.env`
3. เปิด comment บล็อก `cloudflared:` ใน `docker-compose.yml` แล้ว `docker compose up -d`
4. ในหน้า tunnel → **Public Hostname / Published application** → เพิ่ม
   - Subdomain: `tasks` · Domain: `yourdomain.com`
   - Service: `HTTP` → `taskbook:8000`
5. เปิด `https://tasks.yourdomain.com` ได้จากทุกที่

> **ความปลอดภัย:** พอขึ้น internet แล้ว แนะนำให้เพิ่ม **Cloudflare Access** (Zero Trust → Access → Applications)
> ให้เข้าได้เฉพาะอีเมลตัวเอง/ทีม ซ้อนอีกชั้นนอกจาก `APP_PASSWORD` และตั้ง `APP_SECRET` ให้ยาวและสุ่ม

## 5. Push ขึ้น GitHub

```bash
git init && git add . && git commit -m "TaskBook v1"
git branch -M main
git remote add origin https://github.com/<you>/taskbook.git
git push -u origin main
```
`.env` และ `data/` ถูก ignore ไว้แล้ว รหัสผ่านจะไม่หลุดขึ้น GitHub

---

## โครงสร้าง

```
app/main.py          API + quick-add parser + SQLite
app/static/          index.html, app.js, style.css
tests/test_api.py    pytest
Dockerfile, docker-compose.yml, .env.example
```

### กติกาการนับ
- **On me** = งานที่ยังไม่ปิด, owner = me, สถานะไม่ใช่ Waiting
- **Waiting on others** = งานที่ยังไม่ปิด ที่สถานะ Waiting หรือมอบให้คนอื่น
- **Progress** = done ÷ (ทั้งหมด − cancelled)
