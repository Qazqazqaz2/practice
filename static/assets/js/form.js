function submitForm(event) {
    event.preventDefault();
    
    const form = event.target;
    const submitButton = form.querySelector('button[type="submit"]');
    const originalButtonText = submitButton.textContent;
    
    // Отключаем кнопку и показываем загрузку
    submitButton.disabled = true;
    submitButton.textContent = 'Отправка...';
    
    // Собираем данные формы
    const formData = new FormData(form);
    
    // Проверяем наличие CSRF токена
    const csrfToken = formData.get('csrf_token');
    if (!csrfToken) {
        console.error('CSRF token missing - attempting to add it from cookies');
        // Попробуем прочитать CSRF из cookies для резервного способа
        document.cookie.split(';').forEach(cookie => {
            const parts = cookie.trim().split('=');
            if (parts[0] === 'PHPSESSID') {
                console.log('Found session cookie:', parts[1]);
            }
        });
        
        // Обновляем страницу для получения нового токена
        alert('Ошибка безопасности: отсутствует защитный токен. Страница будет перезагружена.');
        location.reload();
        return false;
    }
    
    
    // Отправляем запрос с явными заголовками
    fetch('/api/send-form.php', {
        method: 'POST',
        body: formData,
        headers: {
            'X-Requested-With': 'XMLHttpRequest'
        },
        credentials: 'same-origin' // Важно для работы с сессиями
    })
    .then(response => {
        return response.json();
    })
    .then(data => {
        if (data.success) {
            // Очищаем форму и показываем успешное сообщение
            form.reset();
            alert('Спасибо! Мы свяжемся с вами в ближайшее время.');
            // Сбрасываем значение телефона
            const phoneInput = form.querySelector('input[name="phone"]');
            if (phoneInput) {
                phoneInput.value = '+7 (';
            }
        } else {
            // Показываем подробные ошибки
            if (data.errors && data.errors.length > 0) {
                // Проверяем наличие ошибки с CSRF токеном
                if (data.errors.some(error => error.includes('CSRF'))) {
                    alert('Ошибка безопасности: ' + data.errors.join('\n') + '\nСтраница будет перезагружена для обновления.');
                    location.reload();
                    return;
                }
                alert('Ошибка: ' + data.errors.join('\n'));
            } else {
                alert('Ошибка при отправке формы без деталей');
            }
        }
    })
    .catch(error => {
        console.error('Fetch error:', error);
        alert('Произошла ошибка при отправке формы. Пожалуйста, попробуйте позже.');
    })
    .finally(() => {
        // Возвращаем кнопку в исходное состояние
        submitButton.disabled = false;
        submitButton.textContent = originalButtonText;
    });
    
    return false;
}

// Маска для телефона - полностью переработанная версия
document.addEventListener('DOMContentLoaded', function() {
    // Добавляем обработчик отправки формы
    const form = document.getElementById('helpForm');
    if (form) {
        form.addEventListener('submit', function(event) {
            submitForm(event);
        });
    }
    
    const phoneInputs = document.querySelectorAll('input[name="phone"]');
    
    phoneInputs.forEach(function(phoneInput) {
        if (!phoneInput) return;
        
        // Храним чистый номер (только цифры) в data-атрибуте
        phoneInput.dataset.rawPhone = '';
        
        // Начальная маска
        phoneInput.value = '+7 (';
        
        // Обработчик ввода
        phoneInput.addEventListener('input', function(e) {
            // Получаем текущую позицию курсора и значение
            const cursorPos = this.selectionStart;
            const currentValue = this.value;
            const previousValue = this.previousValue || '+7 (';
            const wasDelete = currentValue.length < previousValue.length;
            
            // Сохраняем текущее значение для следующего сравнения
            this.previousValue = currentValue;
            
            // Получаем текущий чистый номер
            let rawPhone = this.dataset.rawPhone || '';
            
            // Если была операция удаления (Backspace или Delete)
            if (wasDelete) {
                // Проверка на нажатие Backspace
                const deletedChar = getDeletedChar(previousValue, currentValue, cursorPos);
                
                // Если удалена цифра, обновляем чистый номер
                if (deletedChar && /\d/.test(deletedChar)) {
                    // Найдем индекс удаленной цифры в чистом номере
                    // Подсчитываем число цифр до текущей позиции курсора
                    const cleanIndex = getCleanPositionFromFormatted(previousValue, cursorPos);
                    if (cleanIndex >= 0) {
                        // Удаляем найденную цифру из чистого номера
                        rawPhone = rawPhone.substring(0, cleanIndex) + 
                                  rawPhone.substring(cleanIndex + 1);
                    }
                }
            } else {
                // Обработка ввода (не удаления)
                // Извлекаем цифры из текущего значения, пропуская первую цифру (7)
                let allDigits = currentValue.replace(/\D/g, '');
                if (allDigits.startsWith('7')) {
                    allDigits = allDigits.substring(1);
                }
                
                // Ограничиваем до 10 цифр
                allDigits = allDigits.substring(0, 10);
                
                // Обновляем чистый номер
                rawPhone = allDigits;
            }
            
            // Сохраняем чистый номер
            this.dataset.rawPhone = rawPhone;
            
            // Форматируем номер для отображения
            let formattedPhone = '+7 (';
            
            if (rawPhone.length > 0) {
                formattedPhone += rawPhone.substring(0, 3);
            }
            
            if (rawPhone.length > 3) {
                formattedPhone += ') ' + rawPhone.substring(3, 6);
            } else if (rawPhone.length === 3) {
                formattedPhone += ')';
            }
            
            if (rawPhone.length > 6) {
                formattedPhone += '-' + rawPhone.substring(6, 8);
            }
            
            if (rawPhone.length > 8) {
                formattedPhone += '-' + rawPhone.substring(8, 10);
            }
            
            // Обновляем значение поля с форматированным номером
            this.value = formattedPhone;
            
            // Расчитываем новую позицию курсора
            let newCursorPos = 4; // После "+7 ("
            
            if (wasDelete) {
                // При удалении сохраняем позицию курсора на месте удаления
                newCursorPos = cursorPos;
                
                // Если в результате удаления изменилось форматирование
                // (удалили последнюю цифру из группы), корректируем позицию
                if (cursorPos === 8 && previousValue.length > 8) { // Удалили последнюю цифру перед ")"
                    newCursorPos = 7;
                } else if (cursorPos === 13 && previousValue.length > 13) { // Удалили последнюю цифру перед первым "-"
                    newCursorPos = 12;
                } else if (cursorPos === 16 && previousValue.length > 16) { // Удалили последнюю цифру перед вторым "-"
                    newCursorPos = 15;
                }
            } else {
                // При вводе цифры ставим курсор после введенной цифры
                // Позиции соответствуют форматированному номеру
                if (rawPhone.length <= 3) {
                    // В пределах скобок "+7 (XXX"
                    newCursorPos = 4 + rawPhone.length;
                } else if (rawPhone.length <= 6) {
                    // После скобок "+7 (XXX) XXX"
                    newCursorPos = 9 + (rawPhone.length - 3);
                } else if (rawPhone.length <= 8) {
                    // После первого дефиса "+7 (XXX) XXX-XX"
                    newCursorPos = 13 + (rawPhone.length - 6);
                } else if (rawPhone.length <= 10) {
                    // После второго дефиса "+7 (XXX) XXX-XX-XX"
                    newCursorPos = 16 + (rawPhone.length - 8);
                }
            }
            
            // Ограничиваем новую позицию
            newCursorPos = Math.min(newCursorPos, this.value.length);
            newCursorPos = Math.max(newCursorPos, 4); // Не позволяем курсору быть перед "+7 ("
            
            // Устанавливаем курсор
            setTimeout(() => {
                this.setSelectionRange(newCursorPos, newCursorPos);
            }, 0);
        });
        
        // Функция для определения удаленного символа
        function getDeletedChar(previousValue, currentValue, cursorPos) {
            // Находим различающийся символ между предыдущим и текущим значением
            let i = 0;
            while (i < currentValue.length && i < previousValue.length && 
                  currentValue[i] === previousValue[i]) {
                i++;
            }
            
            // Возвращаем символ, который был удален
            return previousValue[i];
        }
        
        // Вспомогательная функция для определения позиции цифры в чистом номере
        function getCleanPositionFromFormatted(formatted, cursorPos) {
            let digitCount = 0;
            
            // Подсчитываем количество цифр до позиции курсора
            for (let i = 0; i < cursorPos; i++) {
                if (/\d/.test(formatted[i])) {
                    digitCount++;
                }
            }
            
            // Отнимаем 1 для учета префикса "7" в начале номера
            return digitCount > 0 ? digitCount - 1 : -1;
        }
        
        // Предотвращаем удаление префикса и специальная обработка Backspace
        phoneInput.addEventListener('keydown', function(e) {
            const cursorPos = this.selectionStart;
            const cursorEnd = this.selectionEnd;
            const hasSelection = cursorPos !== cursorEnd;
            
            // Защита префикса при выделении
            if (hasSelection && cursorPos < 4) {
                // Если выделение включает префикс "+7 ("
                if (e.key === 'Backspace' || e.key === 'Delete') {
                    e.preventDefault();
                    // Если выделение выходит за префикс, удаляем только часть после префикса
                    if (cursorEnd > 4) {
                        this.setSelectionRange(4, cursorEnd);
                        // Не предотвращаем действие, чтобы удалить выделенное без префикса
                        return;
                    }
                }
            }
            
            // Если нет выделения и это Backspace или Delete
            if (!hasSelection && (e.key === 'Backspace' || e.key === 'Delete')) {
                // Защита префикса при обычном удалении
                if ((e.key === 'Backspace' && cursorPos <= 4) || 
                    (e.key === 'Delete' && cursorPos < 4)) {
                    e.preventDefault();
                    return;
                }
                
                // Специальная обработка для Backspace около форматирующих символов
                if (e.key === 'Backspace') {
                    // Если курсор после форматирующего символа, перемещаем его до символа
                    if (cursorPos === 9) { // Курсор после ")"
                        e.preventDefault();
                        this.setSelectionRange(8, 8);
                        // Симулируем нажатие Backspace в правильной позиции
                        document.execCommand('delete', false);
                        return;
                    } else if (cursorPos === 10) { // Курсор после пробела
                        e.preventDefault();
                        this.setSelectionRange(8, 8);
                        // Симулируем нажатие Backspace в правильной позиции
                        document.execCommand('delete', false);
                        return;
                    } else if (cursorPos === 14) { // Курсор после первого дефиса
                        e.preventDefault();
                        this.setSelectionRange(13, 13);
                        document.execCommand('delete', false);
                        return;
                    } else if (cursorPos === 17) { // Курсор после второго дефиса
                        e.preventDefault();
                        this.setSelectionRange(16, 16);
                        document.execCommand('delete', false);
                        return;
                    }
                }
                
                // Специальная обработка для Delete перед форматирующими символами
                if (e.key === 'Delete') {
                    if (cursorPos === 7) { // Перед ")"
                        e.preventDefault();
                        this.setSelectionRange(9, 9); // Перемещаем за ")"
                        return;
                    } else if (cursorPos === 12) { // Перед первым дефисом
                        e.preventDefault();
                        this.setSelectionRange(14, 14); // Перемещаем за дефис
                        return;
                    } else if (cursorPos === 15) { // Перед вторым дефисом
                        e.preventDefault();
                        this.setSelectionRange(17, 17); // Перемещаем за дефис
                        return;
                    }
                }
            }
            
            // Разрешаем цифры и управляющие клавиши
            if (!/\d/.test(e.key) && 
                !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Tab', 'Escape', 'Home', 'End'].includes(e.key) &&
                !((e.ctrlKey || e.metaKey) && ['a', 'c', 'v', 'x', 'z', 'y', 'A', 'C', 'V', 'X', 'Z', 'Y'].includes(e.key))) {
                e.preventDefault();
            }
        });
        
        // Очистка при фокусе, если номер пустой
        phoneInput.addEventListener('focus', function() {
            if (!this.dataset.rawPhone || this.dataset.rawPhone.length === 0) {
                this.value = '+7 (';
                this.previousValue = '+7 (';
            }
        });
        
        // Обработчик вставки текста
        phoneInput.addEventListener('paste', function(e) {
            e.preventDefault();
            
            // Получаем вставляемый текст
            const pastedText = (e.clipboardData || window.clipboardData).getData('text');
            
            // Извлекаем только цифры
            const digits = pastedText.replace(/\D/g, '');
            
            // Удаляем префикс 7 или 8 в начале, если он есть
            let rawPhone = digits;
            if (rawPhone.startsWith('7') || rawPhone.startsWith('8')) {
                rawPhone = rawPhone.substring(1);
            }
            
            // Ограничиваем до 10 цифр
            rawPhone = rawPhone.substring(0, 10);
            
            // Сохраняем чистый номер
            this.dataset.rawPhone = rawPhone;
            this.previousValue = this.value;
            
            // Вызываем событие input для форматирования
            this.dispatchEvent(new Event('input'));
        });
    });
});