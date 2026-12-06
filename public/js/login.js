const form = document.getElementById('loginForm');
const errorBox = document.getElementById('errorBox');
const submitBtn = document.getElementById('submitBtn');
const togglePass = document.getElementById('togglePass');
const passwordInput = document.getElementById('password');

if (localStorage.getItem('token')) {
  window.location.href = 'dashboard.html';
}

togglePass.addEventListener('click', () => {
  passwordInput.type = passwordInput.type === 'password' ? 'text' : 'password';
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorBox.classList.remove('show');

  const username = document.getElementById('username').value.trim();
  const password = passwordInput.value;

  if (!username || !password) {
    errorBox.textContent = 'Completa usuario y contraseña.';
    errorBox.classList.add('show');
    return;
  }

  submitBtn.classList.add('loading');
  submitBtn.disabled = true;

  try {
    const res = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();

    if (!data.ok) {
      throw new Error(data.mensaje || 'No se pudo iniciar sesión');
    }

    localStorage.setItem('token', data.token);
    localStorage.setItem('usuario', JSON.stringify(data.usuario));
    window.location.href = 'dashboard.html';
  } catch (err) {
    errorBox.textContent = err.message || 'Usuario o contraseña incorrectos.';
    errorBox.classList.add('show');
    submitBtn.classList.remove('loading');
    submitBtn.disabled = false;
  }
});
