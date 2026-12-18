package authtest

import (
	"strings"
	"sync"

	"github.com/zalando/go-keyring"
)

type Keyring struct {
	mu        sync.Mutex
	values    map[string]string
	Err       error
	DeleteErr error
}

func NewKeyring() *Keyring {
	return &Keyring{values: map[string]string{}}
}

func (m *Keyring) Set(service, user, password string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.Err != nil {
		return m.Err
	}
	m.values[service+"\x00"+user] = password
	return nil
}

func (m *Keyring) Get(service, user string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.Err != nil {
		return "", m.Err
	}
	value, ok := m.values[service+"\x00"+user]
	if !ok {
		return "", keyring.ErrNotFound
	}
	return value, nil
}

func (m *Keyring) Delete(service, user string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.Err != nil {
		return m.Err
	}
	if m.DeleteErr != nil {
		return m.DeleteErr
	}
	key := service + "\x00" + user
	if _, ok := m.values[key]; !ok {
		return keyring.ErrNotFound
	}
	delete(m.values, key)
	return nil
}

func (m *Keyring) DeleteAll(service string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.Err != nil {
		return m.Err
	}
	for key := range m.values {
		if strings.HasPrefix(key, service+"\x00") {
			delete(m.values, key)
		}
	}
	return nil
}
