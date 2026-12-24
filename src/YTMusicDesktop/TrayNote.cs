using System.IO;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using Path = System.IO.Path;

namespace YTMusicDesktop;

/// <summary>A small card above the clock, the first time the window's X only hides telnes: that it's still on,
/// where to find it, and "Quit instead". It takes no focus and holds nothing up; it leaves by itself after a while.</summary>
public sealed class TrayNote : Window
{
    static readonly Brush Panel = Paint(0x1d, 0x1d, 0x1f), Text = Paint(0xf4, 0xf4, 0xf5), Muted = Paint(0xb4, 0xb4, 0xba),
        Accent = Paint(0xff, 0xd2, 0x3f), Ink = Paint(0x11, 0x11, 0x11), Quiet = Paint(0x33, 0x33, 0x36);
    static SolidColorBrush Paint(byte r, byte g, byte b) { var x = new SolidColorBrush(Color.FromRgb(r, g, b)); x.Freeze(); return x; }

    /// <summary>The test copy's note stays off the screen, like its window.</summary>
    public bool Aside { get; init; }

    public TrayNote(bool playing, Action quit)
    {
        Title = "telnes";
        WindowStyle = WindowStyle.None;
        AllowsTransparency = true;
        Background = Brushes.Transparent;
        ResizeMode = ResizeMode.NoResize;
        ShowInTaskbar = false;
        ShowActivated = false;
        Topmost = true;
        SizeToContent = SizeToContent.Height;
        Width = 392;
        FontFamily = new FontFamily("Segoe UI");

        var head = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 0, 0, 8) };
        head.Children.Add(new Image { Source = new BitmapImage(new Uri(Path.Combine(AppContext.BaseDirectory, "ui", "icon.png"))) { DecodePixelWidth = 64 }, Width = 32, Height = 32, Margin = new Thickness(0, 0, 12, 0) });
        head.Children.Add(new TextBlock { Text = Lang.T("telnes is still on"), Foreground = Text, FontSize = 17, FontWeight = FontWeights.Bold, VerticalAlignment = VerticalAlignment.Center });

        var ok = Pill(Lang.T("OK"), Accent, Ink);
        ok.Click += (_, _) => Close();
        var end = Pill(Lang.T("Quit instead"), Quiet, Text);
        end.Click += (_, _) => { Close(); quit(); };
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(0, 16, 0, 0) };
        buttons.Children.Add(ok);
        buttons.Children.Add(end);

        var all = new StackPanel();
        all.Children.Add(head);
        all.Children.Add(Line(Lang.T(playing ? "Your music keeps playing." : "It waits by the clock, ready to play."), Text));
        all.Children.Add(Line(Lang.T("To open it, click its icon by the clock. Not there? Click the small arrow ^ first."), Muted));
        all.Children.Add(buttons);
        Content = new Border
        {
            Margin = new Thickness(16), Padding = new Thickness(20), CornerRadius = new CornerRadius(16), Background = Panel, Child = all,
            BorderBrush = Quiet, BorderThickness = new Thickness(1),
            Effect = new DropShadowEffect { BlurRadius = 16, ShadowDepth = 3, Opacity = .5, Color = Colors.Black },
        };
        AutomationProperties.SetLiveSetting(all, AutomationLiveSetting.Polite);

        var away = new DispatcherTimer { Interval = TimeSpan.FromSeconds(45) };
        away.Tick += (_, _) => { if (IsMouseOver) return; away.Stop(); Close(); };
        Closed += (_, _) => away.Stop();
        KeyDown += (_, e) => { if (e.Key == Key.Escape) Close(); };
        SizeChanged += (_, _) => Place();
        Loaded += (_, _) => { Place(); away.Start(); };
    }

    // Above the clock: the corner of the screen Windows' own icons sit in.
    void Place()
    {
        if (Aside) { Left = SystemParameters.VirtualScreenLeft - 3000; Top = 100; return; }
        var area = SystemParameters.WorkArea;
        Left = area.Right - ActualWidth;
        Top = area.Bottom - ActualHeight;
    }

    static TextBlock Line(string text, Brush color) => new() { Text = text, Foreground = color, FontSize = 14, LineHeight = 21, TextWrapping = TextWrapping.Wrap };

    static Button Pill(string text, Brush back, Brush color)
    {
        var face = new FrameworkElementFactory(typeof(Border), "Face");
        face.SetValue(Border.BackgroundProperty, back);
        face.SetValue(Border.CornerRadiusProperty, new CornerRadius(20));
        var words = new FrameworkElementFactory(typeof(ContentPresenter));
        words.SetValue(HorizontalAlignmentProperty, HorizontalAlignment.Center);
        words.SetValue(VerticalAlignmentProperty, VerticalAlignment.Center);
        words.SetValue(MarginProperty, new Thickness(18, 0, 18, 0));
        face.AppendChild(words);
        var look = new ControlTemplate(typeof(Button)) { VisualTree = face };
        var over = new Trigger { Property = IsMouseOverProperty, Value = true };
        over.Setters.Add(new Setter(OpacityProperty, .88, "Face"));
        look.Triggers.Add(over);
        return new Button { Content = text, Template = look, Foreground = color, FontSize = 14, FontWeight = FontWeights.Bold, Height = 40, Margin = new Thickness(8, 0, 0, 0), Cursor = Cursors.Hand };
    }
}
