<?php
// Определяем константу для безопасного доступа
define('SECURE_ACCESS', true);

// Настраиваем параметры сессии перед запуском
ini_set('session.cookie_httponly', 1);
ini_set('session.use_only_cookies', 1);

// Устанавливаем параметры cookie до запуска сессии
if (PHP_VERSION_ID >= 70300) {
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => '/',
        'domain' => '', // Пустая строка означает текущий домен
        'secure' => isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] === 'on',
        'httponly' => true,
        'samesite' => 'Lax'
    ]);
} else {
    session_set_cookie_params(
        0,
        '/; samesite=Lax',
        '',
        isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] === 'on',
        true
    );
}

// Теперь запускаем сессию
session_start();

// Логируем информацию о сессии для отладки
error_log('Form handler session ID: ' . session_id());
error_log('Session CSRF token: ' . (isset($_SESSION['csrf_token']) ? $_SESSION['csrf_token'] : 'не установлен'));

// Подключаем файл с функциями безопасности
require_once __DIR__ . '/../security.php';

// Инициализируем защитные заголовки
Security::initSecurityHeaders();

// Запрещаем прямой доступ только при переходе по ссылке в браузере
// Добавляем проверку на AJAX запрос и разрешаем такие запросы
$isAjax = !empty($_SERVER['HTTP_X_REQUESTED_WITH']) && strtolower($_SERVER['HTTP_X_REQUESTED_WITH']) == 'xmlhttprequest';
$isPost = $_SERVER['REQUEST_METHOD'] === 'POST';

// Конфигурация
define('TELEGRAM_BOT_TOKEN', '7614155202:AAGkT-f83jj2GWY69xMSM8aKsL_lZo4s1Co'); // Токен бота
define('TELEGRAM_CHAT_ID', '1327953308'); // ID пользователя
define('MAX_REQUESTS_PER_HOUR', 5); // Ограничение для отображения в сообщении (не используется для блокировки)

class FormHandler {
    private $ip;
    private $errors = [];
    private $debug = true; // Включаем режим отладки для диагностики проблемы

    public function __construct() {
        // Получаем реальный IP адрес через класс безопасности
        $this->ip = Security::getRealIP();
    }
    
    private function validateInput($data) {
        $data = array_map('trim', $data);
        
        // Проверка имени - необязательное поле
        if (!empty($data['name']) && strlen($data['name']) > 100) {
            $this->errors[] = 'Имя слишком длинное (макс. 100 символов)';
            return false;
        }
        
        // Проверка организации - необязательное поле
        if (!empty($data['organization']) && strlen($data['organization']) > 200) {
            $this->errors[] = 'Название организации слишком длинное (макс. 200 символов)';
            return false;
        }
        
        // Проверка телефона - обязательное поле
        if (empty($data['phone']) || !preg_match('/^\+7\s?\(\d{3}\)\s?\d{3}-\d{2}-\d{2}$/', $data['phone'])) {
            $this->errors[] = 'Некорректный номер телефона';
            return false;
        }

        return true;
    }

    private function sendToTelegram($message) {
        try {
            // Проверяем ID чата - должен быть числом
            $chatId = TELEGRAM_CHAT_ID;
            // Убираем лишние кавычки, если они есть
            $chatId = trim($chatId, '"\'');
            
            // Проверяем, является ли ID чата числом
            if (!is_numeric($chatId)) {
                $this->errors[] = "Invalid chat_id: '$chatId'. Must be a numeric value.";
                error_log("Invalid Telegram chat_id: '$chatId'");
                return false;
            }
            
            // Создаем URL для API запроса
            $url = "https://api.telegram.org/bot" . TELEGRAM_BOT_TOKEN . "/sendMessage";
            
            // Подготавливаем данные для отправки
            $postData = [
                'chat_id' => $chatId,
                'text' => $message,
                'parse_mode' => 'HTML'
            ];
            
            // Логируем данные запроса в отладочном режиме
            if ($this->debug) {
                error_log("Telegram request: " . json_encode($postData));
            }
            
            // Инициализируем cURL с безопасными настройками
            $ch = curl_init();
            curl_setopt($ch, CURLOPT_URL, $url);
            curl_setopt($ch, CURLOPT_POST, 1);
            curl_setopt($ch, CURLOPT_POSTFIELDS, $postData);
            curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
            curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, true); // Проверка SSL сертификата
            curl_setopt($ch, CURLOPT_SSL_VERIFYHOST, 2);    // Строгая проверка хоста
            curl_setopt($ch, CURLOPT_TIMEOUT, 10);
            curl_setopt($ch, CURLOPT_USERAGENT, 'Secure Form Handler');
            
            // Выполняем запрос
            $response = curl_exec($ch);
            $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $error = curl_error($ch);
            
            // Закрываем соединение
            curl_close($ch);
            
            // Логируем ответ
            if ($this->debug) {
                error_log("Telegram response code: $httpCode, Response: $response, Error: $error");
            }
            
            // Декодируем JSON-ответ от Telegram API
            $responseData = json_decode($response, true);
            
            // Обрабатываем потенциальные ошибки
            if ($httpCode !== 200 || !isset($responseData['ok']) || $responseData['ok'] !== true) {
                $errorDescription = isset($responseData['description']) ? $responseData['description'] : 'Unknown error';
                
                // Если проблема с чатом
                if (strpos($errorDescription, 'chat not found') !== false) {
                    $this->errors[] = "Telegram Error: Чат с ID '$chatId' не найден. Возможно, бот не добавлен в чат или вы не начали диалог с ботом.";
                    $this->errors[] = "Пожалуйста, откройте Telegram и отправьте сообщение /start боту @" . $this->getBotUsername();
                } else {
                    $this->errors[] = "Telegram API Error ($httpCode): $errorDescription";
                }
                
                if (!empty($error)) {
                    $this->errors[] = "cURL Error: $error";
                }
                
                // Логируем подозрительную активность
                Security::logSuspiciousActivity('telegram_api_error', [
                    'error' => $errorDescription,
                    'curl_error' => $error,
                    'http_code' => $httpCode
                ]);
                
                return false;
            }
            
            return true;
        } catch (Exception $e) {
            $this->errors[] = "Exception while sending to Telegram: " . $e->getMessage();
            Security::logSuspiciousActivity('telegram_exception', $e->getMessage());
            return false;
        }
    }
    
    /**
     * Получает имя пользователя бота
     */
    private function getBotUsername() {
        try {
            $botInfo = @file_get_contents("https://api.telegram.org/bot" . TELEGRAM_BOT_TOKEN . "/getMe");
            $botInfoData = json_decode($botInfo, true);
            
            if (isset($botInfoData['ok']) && $botInfoData['ok'] === true && isset($botInfoData['result']['username'])) {
                return $botInfoData['result']['username'];
            }
            
            return "вашему боту";
        } catch (Exception $e) {
            return "вашему боту";
        }
    }

    public function handleRequest() {
        try {
            // Проверяем метод запроса
            if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
                $this->errors[] = 'Invalid request method';
                return $this->sendResponse();
            }

            // Логируем информацию о текущем запросе
            error_log('Form submission - POST data: ' . json_encode($_POST));
            error_log('CSRF token in POST: ' . (isset($_POST['csrf_token']) ? $_POST['csrf_token'] : 'отсутствует'));
            error_log('CSRF token in session: ' . (isset($_SESSION['csrf_token']) ? $_SESSION['csrf_token'] : 'отсутствует'));

            // Проверка на превышение лимита запросов
            if (!Security::rateLimiter('form_submission', 5, 60)) {
                $this->errors[] = 'Too many requests. Please try again later.';
                Security::logSuspiciousActivity('rate_limit_exceeded', $_SERVER['REMOTE_ADDR']);
                return $this->sendResponse();
            }
            
            // Проверяем CSRF токен
            if (isset($_POST['csrf_token'])) {
                if (!Security::validateCsrfToken($_POST['csrf_token'])) {
                    $this->errors[] = 'Invalid CSRF token. Please refresh the page and try again.';
                    Security::logSuspiciousActivity('csrf_violation', [
                        'provided_token' => $_POST['csrf_token'],
                        'session_token' => $_SESSION['csrf_token'] ?? 'не установлен',
                        'session_id' => session_id(),
                        'ip' => $this->ip
                    ]);
                    return $this->sendResponse();
                }
            } else {
                $this->errors[] = 'CSRF token missing. Please refresh the page and try again.';
                Security::logSuspiciousActivity('csrf_missing', $this->ip);
                return $this->sendResponse();
            }

            // Очищаем и валидируем входные данные
            $data = Security::sanitizeInput($_POST);
            if (!$this->validateInput($data)) {
                Security::logSuspiciousActivity('invalid_form_data', $data);
                return $this->sendResponse();
            }

            // Безопасно подготавливаем данные для сообщения
            $name = !empty($data['name']) ? preg_replace('/[^\p{L}\s\d]/u', '', $data['name']) : 'Не указано';
            $organization = !empty($data['organization']) ? preg_replace('/[^\p{L}\s\d]/u', '', $data['organization']) : 'Не указано';
            $phone = preg_replace('/[^0-9\+\(\)\-\s]/', '', $data['phone']);
            
            // Формируем сообщение для Telegram (с минимальным форматированием)
            $message = "🔔 Новая заявка с сайта\n\n";
            $message .= "👤 Имя: $name\n";
            $message .= "🏢 Организация: $organization\n";
            $message .= "📱 Телефон: $phone\n";
            $message .= "\n🌐 IP: {$this->ip}\n";
            $message .= "🕒 Время: " . date('Y-m-d H:i:s') . "\n";
            $message .= "📄 Страница: " . (Security::sanitizeUrl($_SERVER['HTTP_REFERER'] ?? 'Не определено')) . "\n";
            
            // Отправляем в Telegram
            if ($this->sendToTelegram($message)) {
                // Безопасно логируем успешную отправку
                error_log("Form submitted successfully from IP: {$this->ip}");
                return $this->sendResponse(true);
            } else {
                if (empty($this->errors)) {
                    $this->errors[] = 'Failed to send message';
                }
                return $this->sendResponse();
            }
        } catch (Exception $e) {
            $this->errors[] = "Exception in handleRequest: " . $e->getMessage();
            Security::logSuspiciousActivity('form_handler_exception', $e->getMessage());
            return $this->sendResponse();
        }
    }

    private function sendResponse($success = false) {
        // Устанавливаем безопасные заголовки для JSON
        header('Content-Type: application/json');
        header('X-Content-Type-Options: nosniff');
        
        // Предотвращаем кэширование ответа
        header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
        header('Pragma: no-cache');
        header('Expires: 0');
        
        echo json_encode([
            'success' => $success,
            'errors' => $this->errors
        ], JSON_HEX_TAG | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_HEX_AMP);
        exit;
    }
}

// Запускаем обработчик
$handler = new FormHandler();
$handler->handleRequest(); 