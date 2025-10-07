# Flask migration notes

Run app (Windows PowerShell):

```powershell
python -m venv venv
./venv/Scripts/Activate.ps1
pip install flask
$env:FLASK_APP="app.py"
python app.py
```

Project structure expected by Flask:

```
practic/
  app.py
  security_utils.py
  templates/
    index.html  (existing homepage, now rendered by Flask)
    admin.html  (admin modal editor)
  static/
    assets/ ... (css, js, images)
  api/
    send-form.php (legacy; consider porting to Flask route)
```

Admin page: visit /admin. It loads homepage HTML into a modal with side-by-side preview and editor, and saves via POST /api/homepage (requires CSRF token automatically injected in templates).


