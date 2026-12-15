package narsil

import (
	"net/http"
	"sync"
	"time"
)

type Config struct {
	URLs             []string
	APIKey           string
	Headers          map[string]string
	Timeout          time.Duration
	MaxResponseBytes int64
	URLSkip          time.Duration
	MaxURLSkip       time.Duration
	HTTPClient       *http.Client
}

type Operations struct {
	transport *transport
}

type Client struct {
	Operations
	capabilitiesMutex sync.Mutex
	capabilities      map[string]bool
}

func New(config Config) (*Client, error) {
	pool, failure := newURLPool(config.URLs, config.URLSkip, config.MaxURLSkip)
	if failure != nil {
		return nil, failure
	}
	if config.MaxResponseBytes < 0 {
		return nil, configInvalid("Config.MaxResponseBytes takes 0 or more bytes, and it received %d", config.MaxResponseBytes)
	}
	headers := http.Header{}
	for name, value := range config.Headers {
		headers.Set(name, value)
	}
	if config.APIKey != "" {
		headers.Set("Authorization", "Bearer "+config.APIKey)
	}
	httpClient := config.HTTPClient
	if httpClient == nil {
		httpClient = &http.Client{
			Transport: http.DefaultTransport.(*http.Transport).Clone(),
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		}
	}
	timeout := config.Timeout
	if timeout < 0 {
		timeout = NoTimeout
	}
	return &Client{Operations: Operations{transport: &transport{
		client:           httpClient,
		pool:             pool,
		headers:          headers,
		timeout:          timeout,
		maxResponseBytes: config.MaxResponseBytes,
	}}}, nil
}

func (c *Client) CloseIdleConnections() {
	c.transport.client.CloseIdleConnections()
}
