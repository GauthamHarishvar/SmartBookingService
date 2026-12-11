const API_BASE_URL = (
  (window.APP_CONFIG && window.APP_CONFIG.API_BASE_URL) ||
  ''
).replace(/\/+$/, '');

function apiUrl(path) {
  return `${API_BASE_URL}${path}`;
}

let services = [];
let selectedServiceId = '';
let adminPassword = '';
let lastAiRecommendation = null;

const navButtons = document.querySelectorAll('.nav-btn');
const sections = document.querySelectorAll('.page-section');
const servicesGrid = document.getElementById('services-grid');
const serviceSelect = document.getElementById('service-select');
const bookingForm = document.getElementById('booking-form');
const bookingMessage = document.getElementById('booking-message');
const trackForm = document.getElementById('track-form');
const trackResult = document.getElementById('track-result');

const aiForm = document.getElementById('ai-form');
const aiProblemInput = document.getElementById('ai-problem-input');
const aiSubmitBtn = document.getElementById('ai-submit-btn');
const aiError = document.getElementById('ai-error');
const aiResult = document.getElementById('ai-result');
const aiCategory = document.getElementById('ai-category');
const aiSuggestedService = document.getElementById('ai-suggested-service');
const aiExplanation = document.getElementById('ai-explanation');
const bookRecommendedBtn = document.getElementById('book-recommended-btn');

const adminLoginBox = document.getElementById('admin-login-box');
const adminLoginForm = document.getElementById('admin-login-form');
const adminPasswordInput = document.getElementById('admin-password-input');
const adminLoginError = document.getElementById('admin-login-error');
const adminDashboard = document.getElementById('admin-dashboard');
const adminLogoutBtn = document.getElementById('admin-logout-btn');
const adminBookingsBody = document.getElementById('admin-bookings-body');
const addServiceForm = document.getElementById('add-service-form');
const addServiceMsg = document.getElementById('add-service-msg');
const adminServicesList = document.getElementById('admin-services-list');

function switchSection(sectionId) {
  sections.forEach((sec) => {
    sec.classList.toggle('active', sec.id === sectionId);
  });
  navButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.section === sectionId);
  });
}

navButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    switchSection(btn.dataset.section);
  });
});

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function getStatusBadgeClass(status) {
  const map = {
    Pending: 'badge-pending',
    Confirmed: 'badge-confirmed',
    Rejected: 'badge-rejected',
    Completed: 'badge-completed'
  };
  return map[status] || 'badge-blue';
}

async function loadServices() {
  try {
    const res = await fetch(apiUrl('/api/services'));
    services = await res.json();
    renderServices();
    renderServiceOptions();
    if (adminPassword) {
      renderAdminServices();
    }
  } catch (error) {
    servicesGrid.innerHTML = '<p class="muted-text">Failed to load services.</p>';
  }
}

function renderServices() {
  if (!services.length) {
    servicesGrid.innerHTML = '<p class="muted-text">No services available at the moment.</p>';
    return;
  }

  servicesGrid.innerHTML = services
    .map(
      (service) => `
      <div class="service-card ${selectedServiceId === service._id ? 'selected' : ''}">
        <div>
          <span class="badge badge-blue">${escapeHtml(service.category)}</span>
          <h3>${escapeHtml(service.name)}</h3>
          <p>${escapeHtml(service.description)}</p>
        </div>
        <div class="service-card-footer">
          <span class="price">$${Number(service.price).toFixed(2)}</span>
          <button type="button" class="btn btn-outline btn-sm select-service-btn" data-id="${service._id}">
            ${selectedServiceId === service._id ? 'Selected' : 'Select'}
          </button>
        </div>
      </div>
    `
    )
    .join('');

  document.querySelectorAll('.select-service-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectService(btn.dataset.id);
      document.getElementById('booking-card').scrollIntoView({ behavior: 'smooth' });
    });
  });
}

function renderServiceOptions() {
  const currentVal = serviceSelect.value;
  serviceSelect.innerHTML = '<option value="">-- Choose a service --</option>';
  services.forEach((service) => {
    const option = document.createElement('option');
    option.value = service._id;
    option.textContent = `${service.name} ($${Number(service.price).toFixed(2)})`;
    serviceSelect.appendChild(option);
  });
  if (selectedServiceId) {
    serviceSelect.value = selectedServiceId;
  } else if (currentVal) {
    serviceSelect.value = currentVal;
  }
}

function selectService(id) {
  selectedServiceId = id;
  serviceSelect.value = id;
  renderServices();
}

serviceSelect.addEventListener('change', (e) => {
  selectedServiceId = e.target.value;
  renderServices();
});

bookingForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  bookingMessage.className = 'alert hidden';

  const payload = {
    serviceId: serviceSelect.value,
    customerName: document.getElementById('customer-name').value.trim(),
    customerEmail: document.getElementById('customer-email').value.trim(),
    customerPhone: document.getElementById('customer-phone').value.trim(),
    appointmentDate: document.getElementById('appointment-date').value,
    appointmentTime: document.getElementById('appointment-time').value,
    problemDescription: document.getElementById('problem-description').value.trim()
  };

  try {
    const res = await fetch(apiUrl('/api/bookings'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();

    if (!res.ok) {
      bookingMessage.textContent = data.error || 'Could not create booking.';
      bookingMessage.className = 'alert alert-error';
      return;
    }

    bookingMessage.innerHTML = `
      <strong>Booking Confirmed!</strong><br />
      Booking ID: <strong>${escapeHtml(data.bookingId)}</strong><br />
      Service: ${escapeHtml(data.serviceName)}<br />
      Status: ${escapeHtml(data.status)}<br />
      Save your Booking ID to track your appointment.
    `;
    bookingMessage.className = 'alert alert-success';
    bookingForm.reset();
    selectedServiceId = '';
    renderServices();
  } catch (error) {
    bookingMessage.textContent = 'Network error. Please try again.';
    bookingMessage.className = 'alert alert-error';
  }
});

trackForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const bookingId = document.getElementById('track-booking-id').value.trim();
  if (!bookingId) {
    return;
  }

  trackResult.className = 'track-result';
  trackResult.textContent = 'Searching...';

  try {
    const res = await fetch(apiUrl(`/api/bookings/track/${encodeURIComponent(bookingId)}`));
    const data = await res.json();

    if (!res.ok) {
      trackResult.innerHTML = `<p class="alert alert-error" style="margin-top:0">${escapeHtml(data.error || 'Booking not found')}</p>`;
      return;
    }

    trackResult.innerHTML = `
      <p><strong>Booking ID:</strong> ${escapeHtml(data.bookingId)}</p>
      <p><strong>Service:</strong> ${escapeHtml(data.serviceName)}</p>
      <p><strong>Customer:</strong> ${escapeHtml(data.customerName)}</p>
      <p><strong>Date & Time:</strong> ${escapeHtml(data.appointmentDate)} at ${escapeHtml(data.appointmentTime)}</p>
      <p><strong>Status:</strong> <span class="badge ${getStatusBadgeClass(data.status)}">${escapeHtml(data.status)}</span></p>
    `;
  } catch (error) {
    trackResult.innerHTML = '<p class="alert alert-error" style="margin-top:0">Failed to fetch booking status.</p>';
  }
});

aiForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const description = aiProblemInput.value.trim();
  if (!description) {
    return;
  }

  aiError.classList.add('hidden');
  aiResult.classList.add('hidden');
  aiSubmitBtn.disabled = true;
  aiSubmitBtn.textContent = 'Analyzing...';

  try {
    const res = await fetch(apiUrl('/api/ai/recommend'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description })
    });
    const data = await res.json();

    if (!res.ok) {
      aiError.textContent = data.error || 'AI assistant could not process your request.';
      aiError.classList.remove('hidden');
      return;
    }

    lastAiRecommendation = {
      ...data,
      description
    };

    aiCategory.textContent = data.category;
    aiSuggestedService.textContent = data.suggestedService;
    aiExplanation.textContent = data.explanation;
    aiResult.classList.remove('hidden');
  } catch (error) {
    aiError.textContent = 'Failed to reach AI assistant. Please try again.';
    aiError.classList.remove('hidden');
  } finally {
    aiSubmitBtn.disabled = false;
    aiSubmitBtn.textContent = 'Get AI Recommendation';
  }
});

bookRecommendedBtn.addEventListener('click', () => {
  if (!lastAiRecommendation) {
    return;
  }
  const targetName = lastAiRecommendation.suggestedService.toLowerCase();
  const targetCategory = lastAiRecommendation.category.toLowerCase();

  const match =
    services.find((s) => s.name.toLowerCase() === targetName) ||
    services.find((s) => s.name.toLowerCase().includes(targetName) || targetName.includes(s.name.toLowerCase())) ||
    services.find((s) => s.category.toLowerCase() === targetCategory);

  if (match) {
    selectService(match._id);
  }

  const problemField = document.getElementById('problem-description');
  if (!problemField.value.trim()) {
    problemField.value = lastAiRecommendation.description;
  }

  switchSection('customer-section');
  document.getElementById('booking-card').scrollIntoView({ behavior: 'smooth' });
});

adminLoginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  adminLoginError.classList.add('hidden');
  const password = adminPasswordInput.value;

  try {
    const res = await fetch(apiUrl('/api/admin/login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });
    const data = await res.json();

    if (!res.ok) {
      adminLoginError.textContent = data.error || 'Invalid password';
      adminLoginError.classList.remove('hidden');
      return;
    }

    adminPassword = password;
    adminPasswordInput.value = '';
    adminLoginBox.classList.add('hidden');
    adminDashboard.classList.remove('hidden');
    await loadAdminData();
  } catch (error) {
    adminLoginError.textContent = 'Network error. Please try again.';
    adminLoginError.classList.remove('hidden');
  }
});

adminLogoutBtn.addEventListener('click', () => {
  adminPassword = '';
  adminDashboard.classList.add('hidden');
  adminLoginBox.classList.remove('hidden');
});

async function loadAdminData() {
  await Promise.all([loadAdminBookings(), loadServices()]);
}

async function loadAdminBookings() {
  try {
    const res = await fetch(apiUrl('/api/admin/bookings'), {
      headers: { 'x-admin-password': adminPassword }
    });
    if (!res.ok) {
      return;
    }
    const data = await res.json();
    document.getElementById('stat-total').textContent = data.stats.total;
    document.getElementById('stat-pending').textContent = data.stats.pending;
    document.getElementById('stat-confirmed').textContent = data.stats.confirmed;
    document.getElementById('stat-completed').textContent = data.stats.completed;
    renderAdminBookings(data.bookings);
  } catch (error) {
    adminBookingsBody.innerHTML = '<tr><td colspan="7">Failed to load bookings.</td></tr>';
  }
}

function renderAdminBookings(bookings) {
  if (!bookings.length) {
    adminBookingsBody.innerHTML = '<tr><td colspan="7">No bookings yet.</td></tr>';
    return;
  }

  adminBookingsBody.innerHTML = bookings
    .map(
      (b) => `
      <tr>
        <td><strong>${escapeHtml(b.bookingId)}</strong></td>
        <td>
          ${escapeHtml(b.customerName)}<br />
          <small>${escapeHtml(b.customerEmail)}</small><br />
          <small>${escapeHtml(b.customerPhone)}</small>
        </td>
        <td>${escapeHtml(b.serviceName)}</td>
        <td>${escapeHtml(b.appointmentDate)}<br /><small>${escapeHtml(b.appointmentTime)}</small></td>
        <td>${escapeHtml(b.problemDescription)}</td>
        <td><span class="badge ${getStatusBadgeClass(b.status)}">${escapeHtml(b.status)}</span></td>
        <td>
          <div class="action-buttons">
            <button class="btn btn-sm btn-primary status-btn" data-id="${b._id}" data-status="Confirmed">Confirm</button>
            <button class="btn btn-sm btn-danger status-btn" data-id="${b._id}" data-status="Rejected">Reject</button>
            <button class="btn btn-sm btn-success status-btn" data-id="${b._id}" data-status="Completed">Complete</button>
          </div>
        </td>
      </tr>
    `
    )
    .join('');

  document.querySelectorAll('.status-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      updateBookingStatus(btn.dataset.id, btn.dataset.status);
    });
  });
}

async function updateBookingStatus(bookingId, status) {
  try {
    const res = await fetch(apiUrl(`/api/admin/bookings/${bookingId}/status`), {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-password': adminPassword
      },
      body: JSON.stringify({ status })
    });
    if (res.ok) {
      await loadAdminBookings();
    }
  } catch (error) {
    console.error('Failed to update status');
  }
}

addServiceForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  addServiceMsg.className = 'alert hidden';

  const payload = {
    name: document.getElementById('new-service-name').value.trim(),
    category: document.getElementById('new-service-category').value,
    price: Number(document.getElementById('new-service-price').value),
    description: document.getElementById('new-service-description').value.trim()
  };

  try {
    const res = await fetch(apiUrl('/api/services'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-password': adminPassword
      },
      body: JSON.stringify(payload)
    });
    const data = await res.json();

    if (!res.ok) {
      addServiceMsg.textContent = data.error || 'Failed to add service.';
      addServiceMsg.className = 'alert alert-error';
      return;
    }

    addServiceMsg.textContent = 'Service added successfully!';
    addServiceMsg.className = 'alert alert-success';
    addServiceForm.reset();
    await loadServices();
  } catch (error) {
    addServiceMsg.textContent = 'Network error. Please try again.';
    addServiceMsg.className = 'alert alert-error';
  }
});

function renderAdminServices() {
  if (!services.length) {
    adminServicesList.innerHTML = '<p class="muted-text">No services available.</p>';
    return;
  }

  adminServicesList.innerHTML = services
    .map(
      (s) => `
      <div class="admin-service-item">
        <div>
          <strong>${escapeHtml(s.name)}</strong> (${escapeHtml(s.category)}) - $${Number(s.price).toFixed(2)}
        </div>
        <button type="button" class="btn btn-sm btn-danger delete-service-btn" data-id="${s._id}">Delete</button>
      </div>
    `
    )
    .join('');

  document.querySelectorAll('.delete-service-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      deleteService(btn.dataset.id);
    });
  });
}

async function deleteService(serviceId) {
  try {
    const res = await fetch(apiUrl(`/api/services/${serviceId}`), {
      method: 'DELETE',
      headers: { 'x-admin-password': adminPassword }
    });
    if (res.ok) {
      await loadServices();
    }
  } catch (error) {
    console.error('Failed to delete service');
  }
}

loadServices();
